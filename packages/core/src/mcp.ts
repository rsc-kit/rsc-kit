// The app's own api routes and queries, as tools an AI app can call.
//
// answerTools(), called from the app's own /mcp route.ts, answers with them.
// A route.ts or a `.query()` that says so is a tool there: its description is
// what it says about itself, its input the schemas it already checks a
// request with. Nothing is offered that did not ask to be.
//
// A call is the request it stands for. A route's tool goes back through the
// app's own handler with the caller's headers, so the route's middleware.ts,
// its schemas and its rate limit answer it as they would anyone; a query
// runs the steps of the client it was built from. There is no second way in,
// and nothing here decides who may do what. Who is calling is the app's to
// say - by an OAuth token, a key, or not at all - so no auth provider is
// known here.
//
// The protocol is @modelcontextprotocol/server's, which the app installs. It
// is handed in by the generated table, never imported here: an app without
// this feature does not have the package.

import { actionStanding } from './action.js'
import { jsonSchemaOf, type JsonSchema } from './openapi.js'
import { isQuery, isQueryValidationError, queryInput, queryOptions, queryRefusal } from './query.js'
import { isRedirectSignal } from './redirectDigest.js'
import { asCall, currentCall } from './toolCall.js'

export { toolCaller } from './toolCall.js'

/** What a tool says about itself. */
export interface McpTool {
  /** What it does and when to use it - what the AI chooses by. */
  description: string
  /** Its name. Derived when left out: `get_products_by_id` for a route, the export's name for a query. */
  name?: string
  /** A name for people, where the AI app shows one. */
  title?: string
  /**
   * Whether this caller is offered it: asked for each request to /mcp, where
   * headers(), cookies() and toolCaller() answer. Not offered, it is neither
   * listed nor callable there, and one that throws is not offered.
   *
   * What is offered, not what is allowed: a route is also reached at its own
   * address, so its guard is still what protects it.
   */
  show?: () => boolean | Promise<boolean>
  /**
   * Hints for the AI app, over the derived ones: a GET or a query is
   * `readOnlyHint`, a PUT `idempotentHint`, a DELETE both `idempotentHint`
   * and `destructiveHint`. An app may ask before running one that is not
   * read-only.
   */
  annotations?: {
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
  }
}

/**
 * What a route.ts exports to offer its methods as tools:
 *
 *     export const mcp = {
 *       GET: { description: 'List products, newest first' },
 *     } satisfies McpRoute
 *
 * A method it does not name is not a tool.
 */
export type McpRoute = Partial<Record<(typeof METHODS)[number], McpTool>>

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

/** What the generated entry hands over for each route.ts. */
export interface McpRouteModule {
  /** The name the route table has for it. */
  name: string
  /** `/api/orders/[id]` */
  pattern: string
  /** The file, for a message. */
  file: string
  methods: string[]
  module: Record<string, unknown>
}

/** What the generated entry hands over for each "use server" module. */
export interface McpServerModule {
  file: string
  module: Record<string, unknown>
}

/** What the server says of itself. */
export interface McpServerInfo {
  name: string
  version: string
  /** Told to the AI once, about the tools as a whole. */
  instructions?: string
}

/**
 * Answer a request as the app would, as the caller of this one. Given by the
 * host: null when the url is not the named route's.
 */
export type Dispatch = (
  route: string,
  path: string,
  init: { method: string; body?: string },
) => Promise<Response | null>

/** The part of @modelcontextprotocol/server this uses. */
export interface McpSdk {
  createMcpHandler(factory: () => never): { fetch(request: Request): Promise<Response> }
  McpServer: new (
    info: { name: string; version: string },
    options: { capabilities: Record<string, unknown>; instructions?: string },
  ) => {
    registerTool(
      name: string,
      config: Record<string, unknown>,
      run: (input: Record<string, unknown>) => Promise<ToolResult>,
    ): unknown
  }
}

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

export interface ToolResult {
  content: Content[]
  isError?: boolean
}

interface Tool {
  name: string
  config: McpTool
  annotations: McpTool['annotations']
  /** For a message: which file offers it. */
  from: string
  inputSchema: () => JsonSchema
  run: (input: Record<string, unknown>, dispatch: Dispatch) => Promise<ToolResult>
}

const NAME = /^[A-Za-z0-9_-]{1,64}$/

// ── Input ────────────────────────────────────────────────────────────────────

type Part = 'params' | 'searchParams' | 'body'

interface Input {
  schema: JsonSchema
  /** The parts whose fields are the tool's own; the others are one field named for the part. */
  flat: Set<Part>
  fields: Record<Part, Set<string>>
}

/** A schema whose fields can be told apart from another's: an object that lists them. */
const listsFields = (schema: JsonSchema): boolean => schema.type === 'object' && schema.properties !== undefined

/**
 * A schema made to sit inside another: its own definitions under names no
 * other part has, and every reference to them following. `#` is itself.
 */
function embedded(schema: JsonSchema, part: Part, defs: Record<string, unknown>): JsonSchema {
  const { $defs, definitions, ...own } = schema as JsonSchema & {
    $defs?: Record<string, unknown>
    definitions?: Record<string, unknown>
  }
  let itself = false

  const follow = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(follow)
    if (value === null || typeof value !== 'object') return value

    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => {
        if (key !== '$ref' || typeof inner !== 'string') return [key, follow(inner)]
        if (inner === '#') itself = true

        return [
          key,
          inner === '#' ? `#/$defs/${part}` : inner.replace(/^#\/(?:\$defs|definitions)\//, `#/$defs/${part}_`),
        ]
      }),
    )
  }

  const moved = follow(own) as JsonSchema

  for (const [key, value] of Object.entries({ ...definitions, ...$defs })) defs[`${part}_${key}`] = follow(value)

  if (itself) defs[part] = moved

  return moved
}

/**
 * One object out of a route's three: `{ id, title }` rather than `{ params:
 * { id }, body: { title } }`, which is what the AI would have to learn. A
 * part whose fields cannot be listed, or that shares a field's name with one
 * before it, is a field of its own instead, named for the part.
 */
export function toolInput(pattern: string, module: Record<string, unknown>, hasBody: boolean): Input {
  const defs: Record<string, unknown> = {}
  const properties: Record<string, JsonSchema> = {}
  const required: string[] = []
  const flat = new Set<Part>()
  const fields: Input['fields'] = { params: new Set(), searchParams: new Set(), body: new Set() }
  let additionalProperties: unknown

  const declared = module.params === undefined ? null : jsonSchemaOf(module.params)
  const own = declared ? embedded(declared, 'params', defs) : null

  flat.add('params')

  // Always the url's: a segment needs a value whatever its schema says.
  for (const [, rest, name] of pattern.matchAll(/\[(\.\.\.)?([^\]]+)\]/g)) {
    fields.params.add(name)
    required.push(name)
    properties[name] =
      own?.properties?.[name] ??
      (rest ? { type: 'string', description: 'One or more path segments, separated by /' } : { type: 'string' })
  }

  const parts: Part[] = hasBody ? ['searchParams', 'body'] : ['searchParams']

  for (const part of parts) {
    if (module[part] === undefined) continue

    const described = jsonSchemaOf(module[part])
    const schema: JsonSchema = described ? embedded(described, part, defs) : part === 'body' ? {} : { type: 'object' }
    const names = Object.keys(schema.properties ?? {})

    if (
      listsFields(schema) &&
      names.every((name) => !Object.hasOwn(properties, name) && !parts.includes(name as Part))
    ) {
      flat.add(part)
      Object.assign(properties, schema.properties)
      required.push(...(schema.required ?? []))

      for (const name of names) fields[part].add(name)

      // The last one's: a body takes the names no other part has.
      additionalProperties = schema.additionalProperties
    } else {
      properties[part] = schema

      // A schema that says nothing, or whose every field is optional, still
      // wants its object: the route is sent what is under this name.
      if (part === 'body' || (schema.required?.length ?? 0) > 0) required.push(part)
    }
  }

  return {
    schema: {
      type: 'object',
      properties,
      ...(required.length > 0 ? { required } : {}),
      ...(additionalProperties === undefined ? {} : { additionalProperties }),
      ...(Object.keys(defs).length > 0 ? { $defs: defs } : {}),
    },
    flat,
    fields,
  }
}

/** A value as a url says it. Null for one it cannot. */
const urlValue = (value: unknown): string | null =>
  value === null || value === undefined ? null : typeof value === 'object' ? JSON.stringify(value) : String(value)

/**
 * The path a tool's params name, or the message for one that names none.
 *
 * `.` and `..` are refused rather than encoded, which does nothing to them: a
 * url resolves them away, and the request would be for another route.
 */
function pathFor(pattern: string, input: Record<string, unknown>): { path: string } | { refused: string } {
  let refused: string | null = null

  const path = pattern.replace(/\[(\.\.\.)?([^\]]+)\]/g, (_, rest: string | undefined, name: string) => {
    const value = input[name]
    const segments = rest
      ? Array.isArray(value)
        ? value.map(String)
        : (urlValue(value) ?? '').split('/')
      : [urlValue(value) ?? '']

    if (segments.length === 0 || segments.some((segment) => /^\.{0,2}$/.test(segment))) {
      refused ??= `${name}: needs a value that names something`
    }

    return segments.map(encodeURIComponent).join('/')
  })

  return refused === null ? { path } : { refused }
}

/** The request a call stands for. */
export function toolRequest(
  pattern: string,
  method: string,
  shape: Input,
  hasBody: boolean,
  input: Record<string, unknown>,
): { path: string; init: { method: string; body?: string } } | { refused: string } {
  const at = pathFor(pattern, input)

  if ('refused' in at) return at

  const taken = new Set([...shape.fields.params, ...shape.fields.searchParams])
  const isNested = (part: Part) =>
    Object.hasOwn(shape.schema.properties ?? {}, part) && !shape.fields.params.has(part) && !shape.flat.has(part)

  // What no part listed: the body's when it has one to give, so a strict
  // schema refuses it by name, and otherwise the query's.
  const rest = Object.fromEntries(
    Object.entries(input).filter(
      ([name]) => !taken.has(name) && !(['searchParams', 'body'] as const).some((p) => p === name && isNested(p)),
    ),
  )
  const named = Object.fromEntries(Object.entries(input).filter(([name]) => shape.fields.searchParams.has(name)))

  const search = isNested('searchParams')
    ? ((input.searchParams ?? {}) as Record<string, unknown>)
    : shape.flat.has('searchParams') && !shape.flat.has('body')
      ? { ...rest, ...named }
      : named
  const query = new URLSearchParams()

  for (const [name, value] of Object.entries(search)) {
    for (const one of Array.isArray(value) ? value : [value]) {
      const said = urlValue(one)

      if (said !== null) query.append(name, said)
    }
  }

  const body = !hasBody ? undefined : isNested('body') ? input.body : shape.flat.has('body') ? rest : undefined

  return {
    path: at.path + (query.size > 0 ? `?${query}` : ''),
    init: { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
  }
}

// ── Answers ──────────────────────────────────────────────────────────────────

const said = (text: string): ToolResult => ({ content: [{ type: 'text', text }] })

/** A refusal as a result the AI reads and can act on, rather than a protocol error it cannot. */
const refusal = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true })

const withFields = (message: string, errors: unknown): string => {
  if (errors === null || typeof errors !== 'object') return message

  const lines = Object.entries(errors as Record<string, unknown>).flatMap(([field, messages]) =>
    (Array.isArray(messages) ? messages : [messages]).map((one) => `- ${field ? `${field}: ` : ''}${one}`),
  )

  return lines.length > 0 ? `${message}\n${lines.join('\n')}` : message
}

const isText = (type: string): boolean =>
  type === '' || /^text\/|[/+](?:json|xml|yaml|javascript|x-ndjson)\b/i.test(type)

function base64(bytes: Uint8Array): string {
  let binary = ''

  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  }

  return btoa(binary)
}

/** A route's answer, as a tool's. */
export async function toolAnswer(response: Response | null): Promise<ToolResult> {
  if (!response) return refusal('Not found')

  const { status, headers } = response
  const type = headers.get('Content-Type') ?? ''
  const elsewhere = headers.get('X-RSC-Redirect') ?? (status >= 300 && status < 400 ? headers.get('Location') : null)

  if (elsewhere !== null) {
    await response.body?.cancel()

    return refusal(`${status === 401 ? 'Not signed in: the' : 'The'} app sent this to ${elsewhere}.`)
  }

  if (status >= 400) {
    const text = isText(type) ? await response.text() : ''
    let message = /^text\/html\b/i.test(type) ? '' : text.trim()

    try {
      const json = JSON.parse(text) as Record<string, unknown>
      const own = json.message ?? json.error

      if (typeof own === 'string') message = withFields(own, json.errors ?? json.validationErrors)
    } catch {
      // Not JSON: its text is its message.
    }

    const wait = headers.get('Retry-After')

    return refusal(
      [message || `Refused with status ${status}.`, wait && /^\d+$/.test(wait) ? `Try again in ${wait} seconds.` : '']
        .filter(Boolean)
        .join('\n'),
    )
  }

  if (/^image\/(?:png|jpeg|gif|webp)\b/i.test(type)) {
    const data = base64(new Uint8Array(await response.arrayBuffer()))

    return { content: [{ type: 'image', data, mimeType: type.split(';')[0] }] }
  }

  if (!isText(type)) {
    await response.body?.cancel()

    return refusal(`The answer is a file (${type.split(';')[0]}), which cannot be shown here.`)
  }

  return said((await response.text()) || 'Done.')
}

/** A query's answer or its refusal, as a tool's: the same statuses and words the read endpoint has. */
async function runQuery(read: () => unknown): Promise<ToolResult> {
  try {
    return said(JSON.stringify(await read()) ?? 'Done.')
  } catch (error) {
    if (isQueryValidationError(error)) return refusal(withFields(error.message, error.errors))
    if (isRedirectSignal(error)) return refusal(`The app sent this to ${error.location}.`)

    const turnedAway = queryRefusal(error)

    if (turnedAway) return refusal(turnedAway.message)

    console.error('[rsc-kit] A query called as an MCP tool threw:', error)

    return refusal('Something went wrong.')
  }
}

// ── The tools ────────────────────────────────────────────────────────────────

/** `GET /api/products/[id]` as `get_products_by_id`. `api` says nothing a tool's name needs. */
export function toolName(method: string, pattern: string): string {
  const parts = pattern
    .split('/')
    .filter(Boolean)
    .map((part) => part.replace(/^\[(?:\.\.\.)?(.+)\]$/, 'by_$1'))

  if (parts[0] === 'api' && parts.length > 1) parts.shift()

  return [method.toLowerCase(), ...parts].join('_').replace(/[^A-Za-z0-9_-]+/g, '_')
}

function checked(name: string, config: unknown, from: string): McpTool {
  const tool = config as McpTool | null

  if (tool === null || typeof tool !== 'object' || typeof tool.description !== 'string' || !tool.description.trim()) {
    throw new Error(
      `[rsc-kit] ${from} offers an MCP tool with no description. Say what it does: it is what the AI chooses by.`,
    )
  }

  if (!NAME.test(tool.name ?? name)) {
    throw new Error(
      `[rsc-kit] ${from} offers an MCP tool named "${tool.name ?? name}". Give it a \`name\` of up to 64 letters, digits, _ and -.`,
    )
  }

  return tool
}

function routeTools(route: McpRouteModule): Tool[] {
  const declared = route.module.mcp

  if (declared === undefined) return []

  if (declared === null || typeof declared !== 'object') {
    throw new Error(
      `[rsc-kit] ${route.file}: export const mcp is an object keyed by method - { GET: { description: '…' } }.`,
    )
  }

  return Object.entries(declared).map(([method, config]) => {
    const from = `${route.file} (${method})`

    if (!(METHODS as readonly string[]).includes(method) || !route.methods.includes(method)) {
      throw new Error(
        `[rsc-kit] ${route.file}: export const mcp names ${method}, which the file does not answer. ` +
          `One of: ${route.methods.filter((m) => (METHODS as readonly string[]).includes(m)).join(', ')}.`,
      )
    }

    const name = toolName(method, route.pattern)
    const tool = checked(name, config, from)
    const hasBody = method !== 'GET' && route.module.body !== undefined
    let input: Input | null = null
    const shape = () => (input ??= toolInput(route.pattern, route.module, hasBody))

    return {
      name: tool.name ?? name,
      config: tool,
      from,
      annotations: {
        ...(method === 'GET' ? { readOnlyHint: true } : {}),
        ...(method === 'PUT' ? { idempotentHint: true } : {}),
        ...(method === 'DELETE' ? { idempotentHint: true, destructiveHint: true } : {}),
        ...tool.annotations,
      },
      inputSchema: () => shape().schema,
      run: async (given, dispatch) => {
        const asked = toolRequest(route.pattern, method, shape(), hasBody, given)

        if ('refused' in asked) return refusal(asked.refused)

        return await toolAnswer(await dispatch(route.name, asked.path, asked.init))
      },
    }
  })
}

function queryTools({ file, module }: McpServerModule): Tool[] {
  return Object.entries(module).flatMap(([name, fn]) => {
    const config = queryOptions(fn).mcp

    // One nobody declared is answered as unknown everywhere else, and the
    // build has already refused it by name.
    if (!isQuery(fn) || config === undefined || actionStanding(fn as never) === 'undeclared') return []

    const from = `${file} (${name})`
    const tool = checked(name, config, from)
    const schema = queryInput(fn)
    const described = schema ? jsonSchemaOf(schema) : null

    // An MCP tool's input is an object. Anything else a query takes - an id
    // on its own, a list - is that object's one field.
    const isObject = !schema || (described !== null && listsFields(described))
    const read = fn as (input?: unknown) => unknown

    return [
      {
        name: tool.name ?? name,
        config: tool,
        from,
        annotations: { readOnlyHint: true, ...tool.annotations },
        inputSchema: () => {
          if (!schema) return { type: 'object', properties: {} }
          if (isObject) return described!

          const defs: Record<string, unknown> = {}
          const input = embedded(described ?? {}, 'body', defs)

          return {
            type: 'object',
            properties: { input },
            required: ['input'],
            ...(Object.keys(defs).length > 0 ? { $defs: defs } : {}),
          }
        },
        run: async (given) => await runQuery(() => (schema ? read(isObject ? given : given.input) : read())),
      } satisfies Tool,
    ]
  })
}

/** Every tool the app offers. Throws for one that cannot be offered, naming the file. */
export function mcpTools(routes: McpRouteModule[], modules: McpServerModule[]): Tool[] {
  const tools = [...routes.flatMap(routeTools), ...modules.flatMap(queryTools)]
  const byName = new Map<string, Tool>()

  for (const tool of tools) {
    const other = byName.get(tool.name)

    if (other) {
      throw new Error(
        `[rsc-kit] ${other.from} and ${tool.from} are both the MCP tool "${tool.name}". Give one a \`name\`.`,
      )
    }

    byName.set(tool.name, tool)
  }

  if (tools.length === 0) {
    throw new Error(
      '[rsc-kit] answerTools() is called and nothing is offered. Export `mcp` from a route.ts - ' +
        "export const mcp = { GET: { description: '…' } } - or give a query one: .query(handler, { mcp: { description: '…' } }).",
    )
  }

  return tools
}

/** What /mcp answers with, built once from the app's routes and queries. */
export interface ToolTable {
  check(): void
  answer(
    request: Request,
    dispatch: Dispatch,
    options?: { caller?: unknown; info?: Partial<McpServerInfo> },
  ): Promise<Response>
}

/** Whether this caller is offered a tool. One that cannot say is not. */
async function shown({ name, config }: Tool): Promise<boolean> {
  if (!config.show) return true

  try {
    return (await config.show()) === true
  } catch (error) {
    console.error(`[rsc-kit] The MCP tool ${name} is not offered, because its \`show\` threw:`, error)

    return false
  }
}

/**
 * The generated table's own. A fresh server per request, with nothing kept
 * between two: any instance can answer any call.
 */
export function toolTable(
  sdk: McpSdk,
  own: McpServerInfo,
  routes: McpRouteModule[],
  modules: McpServerModule[],
): ToolTable {
  let tools: Tool[] | null = null
  const offered = () => (tools ??= mcpTools(routes, modules))

  return {
    check: () => void offered(),
    async answer(request, dispatch, { caller, info } = {}) {
      return await asCall({ caller }, async () => {
        const { instructions, name = own.name, version = own.version } = info ?? {}
        const all = offered()
        const visible = await Promise.all(all.map(shown))
        const theirs = all.filter((_, i) => visible[i])

        const handler = sdk.createMcpHandler(() => {
          const server = new sdk.McpServer(
            { name, version },
            {
              // The list changes with a deploy, never under a connection. Said
              // otherwise, a client holds a stream open to be told.
              capabilities: { tools: { listChanged: false } },
              ...(instructions ? { instructions } : {}),
            },
          )

          for (const tool of theirs) {
            const schema = tool.inputSchema()

            server.registerTool(
              tool.name,
              {
                ...(tool.config.title ? { title: tool.config.title } : {}),
                description: tool.config.description,
                annotations: tool.annotations,
                // Described here and checked by the route or the query, whose
                // refusal names each field.
                inputSchema: {
                  '~standard': {
                    version: 1,
                    vendor: 'rsc-kit',
                    jsonSchema: { input: () => schema, output: () => schema },
                    validate: (value: unknown) => ({ value }),
                  },
                },
              },
              async (input) => {
                try {
                  return await tool.run(input ?? {}, dispatch)
                } catch (error) {
                  console.error(`[rsc-kit] The MCP tool ${tool.name} threw:`, error)

                  return refusal('Something went wrong.')
                }
              },
            )
          }

          return server as never
        })

        return await handler.fetch(request)
      })
    },
  }
}

/** Where the generated entry leaves the table: a function, so it is loaded by the first request for it. */
export const TOOLS = Symbol.for('@rsc-kit/core.tools')

export interface AnswerToolsOptions {
  /**
   * Who the AI app is calling for, once your route has made sure of it: a
   * user id, a key's record, an OAuth token's claims. A tool reads it with
   * `toolCaller()`. Leave it out for tools anyone may use.
   */
  caller?: unknown
  /** What the server calls itself. Default the package.json's name. */
  name?: string
  /** Default the package.json's version. */
  version?: string
  /** Told to the AI once, about the tools as a whole. */
  instructions?: string
}

/**
 * Answer an AI app with the routes and queries that say they are tools.
 *
 *     // src/app/mcp/route.ts
 *     export const POST = (request: Request) => answerTools(request)
 *
 * It checks no one: that is the route's, before it calls this, with whatever
 * the app signs people in with.
 */
export async function answerTools(request: Request, options: AnswerToolsOptions = {}): Promise<Response> {
  const load = (globalThis as Record<symbol, unknown>)[TOOLS] as (() => Promise<{ table: ToolTable }>) | undefined
  const dispatch = currentCall()?.dispatch

  if (!load || !dispatch) {
    throw new Error('[rsc-kit] answerTools() is for a route.ts of a running app: src/app/mcp/route.ts.')
  }

  const { caller, ...info } = options

  return await (await load()).table.answer(request, dispatch, { caller, info })
}
