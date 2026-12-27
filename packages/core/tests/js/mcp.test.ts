// rscKit({ mcp }): the app's routes and queries as MCP tools, called through
// the official client's protocol. What matters is that a call is the request
// it stands for: guarded, checked and counted like one, and never a way to a
// route that was not offered.

import { beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import * as z from 'zod'
import { createActionClient, formData, refuse } from '../../src/action'
import { createRscHandler } from '../../src/host'
import type { RouteManifest } from '../../src/manifest'
import { mcpEndpoint, mcpTools, toolAnswer, toolInput, toolName, toolRequest, type McpRouteModule } from '../../src/mcp'
import { redirect } from '../../src/redirect'
import { headers } from '../../src/request'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('mcp.test.ts')

const route = (pattern: string, module: Record<string, unknown>, methods = ['GET', 'POST', 'PATCH', 'DELETE']) =>
  ({ name: `app${pattern}/route`, pattern, file: `src/app${pattern}/route.ts`, methods, module }) as McpRouteModule

describe('names', () => {
  test('come from the method and the path, without api', () => {
    expect(toolName('GET', '/api/products')).toBe('get_products')
    expect(toolName('GET', '/api/products/[id]')).toBe('get_products_by_id')
    expect(toolName('POST', '/api/files/[...path]')).toBe('post_files_by_path')
    expect(toolName('GET', '/feed.xml')).toBe('get_feed_xml')
    expect(toolName('GET', '/api')).toBe('get_api')
  })
})

describe('the input', () => {
  test('is one object of the fields of all three schemas', () => {
    const { schema } = toolInput(
      '/api/orders/[id]',
      {
        params: z.object({ id: z.number().int() }),
        searchParams: z.object({ expand: z.string().optional() }),
        body: z.object({ title: z.string() }),
      },
      true,
    )

    expect(Object.keys(schema.properties!)).toEqual(['id', 'expand', 'title'])
    expect(schema.properties!.id.type).toBe('integer')
    expect(schema.required).toEqual(['id', 'title'])
  })

  test('a name two parts share puts the second under its own', () => {
    const module = { body: z.object({ id: z.string(), title: z.string() }) }
    const shape = toolInput('/api/orders/[id]', module, true)

    expect(Object.keys(shape.schema.properties!)).toEqual(['id', 'body'])
    expect(toolRequest('/api/orders/[id]', 'PATCH', shape, true, { id: 'a', body: { id: 'b', title: 't' } })).toEqual({
      path: '/api/orders/a',
      init: { method: 'PATCH', body: '{"id":"b","title":"t"}' },
    })
  })

  test('a body that is not an object of fields is under body', () => {
    const shape = toolInput('/api/tags', { body: z.array(z.string()) }, true)

    expect(shape.schema.required).toEqual(['body'])
    expect(toolRequest('/api/tags', 'POST', shape, true, { body: ['a'] })).toMatchObject({ init: { body: '["a"]' } })
  })

  test('a schema that refers to itself still does, inside the whole', () => {
    const Node = z.object({
      name: z.string(),
      get children() {
        return z.array(Node)
      },
    })
    const { schema } = toolInput('/api/tree', { body: Node }, true)
    const refs = JSON.stringify(schema).match(/"\$ref":"[^"]+"/g)!

    expect(refs.length).toBeGreaterThan(0)

    for (const ref of refs) {
      const name = ref.match(/#\/\$defs\/([^"]+)/)![1]

      expect((schema.$defs as Record<string, unknown>)[name]).toBeDefined()
    }
  })

  test('a field nothing lists reaches the body, for its schema to refuse', () => {
    const shape = toolInput('/api/orders', { body: z.strictObject({ title: z.string() }) }, true)

    expect(shape.schema.additionalProperties).toBe(false)
    expect(toolRequest('/api/orders', 'POST', shape, true, { title: 't', titel: 'x' })).toMatchObject({
      init: { body: '{"title":"t","titel":"x"}' },
    })
  })

  test('a query repeats a list, and leaves out what is empty', () => {
    const shape = toolInput('/api/p', { searchParams: z.object({ tag: z.array(z.string()), q: z.string() }) }, false)

    expect(toolRequest('/api/p', 'GET', shape, false, { tag: ['a', 'b&c'], q: null })).toEqual({
      path: '/api/p?tag=a&tag=b%26c',
      init: { method: 'GET' },
    })
  })

  test('a param cannot climb out of its route', () => {
    const shape = toolInput('/api/products/[id]', {}, false)
    const ask = (id: unknown) => toolRequest('/api/products/[id]', 'GET', shape, false, { id })

    for (const id of ['..', '.', '', null, undefined]) expect(ask(id)).toHaveProperty('refused')

    expect(ask('../admin')).toMatchObject({ path: '/api/products/..%2Fadmin' })
    expect(ask('a?b#c')).toMatchObject({ path: '/api/products/a%3Fb%23c' })

    const files = toolInput('/api/files/[...path]', {}, false)

    expect(toolRequest('/api/files/[...path]', 'GET', files, false, { path: 'a/b c' })).toMatchObject({
      path: '/api/files/a/b%20c',
    })
    expect(toolRequest('/api/files/[...path]', 'GET', files, false, { path: 'a/../../admin' })).toHaveProperty(
      'refused',
    )
  })
})

describe('an answer', () => {
  const text = async (response: Response) => {
    const { content, isError } = await toolAnswer(response)

    return [(content[0] as { text: string }).text, isError ?? false]
  }

  test('is its text, and a refusal its message and fields', async () => {
    expect(await text(Response.json([1]))).toEqual(['[1]', false])
    expect(await text(new Response(null, { status: 204 }))).toEqual(['Done.', false])
    expect(await text(Response.json({ message: 'No.', errors: { title: ['Required'] } }, { status: 422 }))).toEqual([
      'No.\n- title: Required',
      true,
    ])
    expect(await text(new Response('Slow down', { status: 429, headers: { 'Retry-After': '40' } }))).toEqual([
      'Slow down\nTry again in 40 seconds.',
      true,
    ])
    expect(await text(new Response('<h1>x</h1>', { status: 500, headers: { 'Content-Type': 'text/html' } }))).toEqual([
      'Refused with status 500.',
      true,
    ])
    expect(await text(new Response(null, { status: 303, headers: { Location: '/login' } }))).toEqual([
      'The app sent this to /login.',
      true,
    ])
  })

  test('an image is one, and any other file is said rather than sent', async () => {
    const image = new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } })

    expect((await toolAnswer(image)).content).toEqual([{ type: 'image', data: 'AQID', mimeType: 'image/png' }])
    expect(await text(new Response('x', { headers: { 'Content-Type': 'application/pdf' } }))).toEqual([
      'The answer is a file (application/pdf), which cannot be shown here.',
      true,
    ])
  })
})

describe('what is refused at the build', () => {
  const offer =
    (module: Record<string, unknown>, methods = ['GET']) =>
    () =>
      mcpTools([route('/api/products', module, methods)], [])

  test('no description, a method the file does not answer, a name that is taken, nothing at all', () => {
    expect(offer({ mcp: { GET: {} } })).toThrow(
      'src/app/api/products/route.ts (GET) offers an MCP tool with no description',
    )
    expect(offer({ mcp: { POST: { description: 'x' } } })).toThrow(
      'names POST, which the file does not answer. One of: GET.',
    )
    expect(offer({ mcp: { GET: { description: 'x', name: 'a b' } } })).toThrow('named "a b"')
    expect(offer({})).toThrow('nothing is offered')
    expect(() =>
      mcpTools(
        [
          route('/api/products', { mcp: { GET: { description: 'x' } } }),
          route('/products', { mcp: { GET: { description: 'x' } } }),
        ],
        [],
      ),
    ).toThrow('are both the MCP tool "get_products"')
  })

  test('a query with bound arguments, which nothing would bind', () => {
    expect(() =>
      createActionClient()
        .public()
        .args(z.tuple([z.string()]))
        .query(async () => 1, { mcp: { description: 'x' } }),
    ).toThrow('.args()')
  })

  test('an action with bound arguments, or one that takes the form itself', () => {
    const client = createActionClient().public()

    expect(() => client.args(z.tuple([z.string()])).handler(async () => 1, { mcp: { description: 'x' } })).toThrow(
      '.args()',
    )
    expect(() => client.input(formData).handler(async () => 1, { mcp: { description: 'x' } })).toThrow(
      '.input(formData)',
    )
  })

  test('an action that says nothing of who may call it', () => {
    const save = createActionClient().handler(async () => 1, { mcp: { description: 'x' } })

    expect(() => mcpTools([], [{ file: 'src/a.ts', module: { save } }])).toThrow('nothing is offered')
  })
})

// ── Called ───────────────────────────────────────────────────────────────────

const signedIn = createActionClient().use(async ({ next }) => {
  if ((await headers()).get('authorization') !== 'Bearer key') refuse('Sign in first.', undefined, { status: 401 })

  return await next()
})

const queries = {
  getTotals: signedIn
    .input(z.object({ year: z.number() }))
    .query(async ({ input }) => ({ year: input.year, total: 5 }), {
      mcp: { description: 'Totals for a year' },
    }),
  getById: signedIn.input(z.string()).query(async ({ input }) => input, { mcp: { description: 'One' } }),
  broken: signedIn.query(
    async () => {
      throw new Error('postgres://secret')
    },
    { mcp: { description: 'Breaks' } },
  ),
  notOffered: signedIn.query(async () => 'hidden'),
}

let stock = 3

const actions = {
  setStock: signedIn
    .input(z.object({ sku: z.string().min(2), stock: z.number().int() }))
    .refusal(z.object({ left: z.number() }))
    .handler(
      async ({ input, refuse, fieldErrors }) => {
        if (input.sku === 'gone') fieldErrors({ sku: 'No such product.' })
        if (input.stock < 0) refuse('Not that many left.', { left: stock })

        stock = input.stock

        return { sku: input.sku, stock }
      },
      { mcp: { description: 'Set how many are in stock', annotations: { destructiveHint: false } } },
    ),
  clear: signedIn.handler(async () => void (stock = 0), { mcp: { description: 'Empty the shelf' } }),
  create: signedIn.handler(async () => redirect('/products/9' as never), { mcp: { description: 'Make one' } }),
  behindLogin: createActionClient()
    .use(async () => redirect('/login' as never))
    .handler(async () => 1, { mcp: { description: 'Behind a redirecting guard' } }),
  breaks: signedIn.handler(
    async () => {
      throw new Error('postgres://secret')
    },
    { mcp: { description: 'Breaks' } },
  ),
  notATool: signedIn.handler(async () => 'hidden'),
}

let seen: { url: string; method: string; body: string; headers: Headers; ip: unknown }[] = []

const products = route('/api/products/[id]', {
  body: z.object({ title: z.string() }),
  mcp: { GET: { description: 'Read a product' }, PATCH: { description: 'Rename a product', title: 'Rename' } },
})

const segments = (pattern: string) =>
  pattern
    .split('/')
    .filter(Boolean)
    .map((part) =>
      part.startsWith('[') ? { type: 'param', value: part.slice(1, -1) } : { type: 'static', value: part },
    )

const api = (pattern: string, methods: string[], middleware: string[] = []) => ({
  name: `app${pattern}/route`,
  segments: segments(pattern),
  methods,
  middleware,
})

const manifest = {
  version: 'b1',
  routes: [],
  intercepts: [],
  apis: [
    api('/mcp', ['POST']),
    api('/api/products/[id]', ['GET', 'PATCH'], ['app/api/middleware']),
    api('/api/products/export', ['GET']),
  ],
} as unknown as RouteManifest

const endpoint = mcpEndpoint(
  { createMcpHandler, McpServer } as never,
  { name: 'shop', version: '1.2.3', instructions: 'Prices are in cents.' },
  [products],
  [
    { file: 'src/queries.ts', module: queries },
    { file: 'src/actions.ts', module: actions },
  ],
)

const engine = {
  manifest: () => manifest,
  async runRouteMiddleware() {
    if ((await headers()).get('authorization') !== 'Bearer key') refuse('Send a key.', undefined, { status: 401 })
  },
  async handleApiRoute(
    name: string,
    request: Request,
    _params: Record<string, string>,
    _allow: string,
    dispatch: Parameters<typeof endpoint.answer>[1],
  ) {
    if (name === 'app/mcp/route') return await endpoint.answer(request, dispatch)

    seen.push({
      url: request.url,
      method: request.method,
      body: await request.text(),
      headers: request.headers,
      ip: (request as { ip?: unknown }).ip,
    })

    return Response.json({ name })
  },
}

const handle = createRscHandler({ engine: engine as never })

async function connect(sent: Record<string, string> = { authorization: 'Bearer key' }) {
  const client = new Client({ name: 'test', version: '1' })

  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://shop.test/mcp'), {
      requestInit: { headers: sent },
      fetch: async (url, init) => {
        const request = new Request(url, init)

        Object.defineProperty(request, 'ip', { value: '203.0.113.7' })

        return (await handle(request))!
      },
    }),
  )

  return client
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: args })

  return [(result.content as { text: string }[])[0].text, result.isError ?? false]
}

beforeEach(() => {
  seen = []
})

describe('an AI app', () => {
  test('is told of what was offered, and nothing else', async () => {
    const client = await connect()
    const { tools } = await client.listTools()

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'behindLogin',
      'breaks',
      'broken',
      'clear',
      'create',
      'getById',
      'getTotals',
      'get_products_by_id',
      'patch_products_by_id',
      'setStock',
    ])
    expect(tools.find((tool) => tool.name === 'get_products_by_id')).toMatchObject({
      description: 'Read a product',
      annotations: { readOnlyHint: true },
    })
    expect(client.getServerVersion()).toMatchObject({ name: 'shop', version: '1.2.3' })
    expect(client.getInstructions()).toBe('Prices are in cents.')
    expect(client.getServerCapabilities()?.tools?.listChanged).toBe(false)
  })

  test("calls a route as itself: its headers and address, not the protocol's", async () => {
    const client = await connect({ authorization: 'Bearer key', 'x-tenant': 'acme', 'x-rsc-version': 'x' })

    expect(await call(client, 'patch_products_by_id', { id: '7', title: 'Lamp' })).toEqual([
      '{"name":"app/api/products/[id]/route"}',
      false,
    ])
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({
      url: 'http://shop.test/api/products/7',
      method: 'PATCH',
      body: '{"title":"Lamp"}',
      ip: '203.0.113.7',
    })
    expect(seen[0].headers.get('x-tenant')).toBe('acme')
    expect(seen[0].headers.get('content-type')).toBe('application/json')
    expect([...seen[0].headers.keys()].filter((name) => /^(mcp-|x-rsc-|accept)/.test(name))).toEqual([])
  })

  test('meets the guard above the route', async () => {
    const client = await connect({})

    expect(await call(client, 'get_products_by_id', { id: '7' })).toEqual(['Send a key.', true])
    expect(seen).toHaveLength(0)
  })

  test('cannot reach a route that was not offered through a param of one that was', async () => {
    const client = await connect()

    expect(await call(client, 'get_products_by_id', { id: 'export' })).toEqual(['Not found', true])
    expect(await call(client, 'get_products_by_id', { id: '..' })).toEqual([
      'id: needs a value that names something',
      true,
    ])
    expect(seen).toHaveLength(0)
  })

  test("runs a query behind its client's steps, and reads its refusals", async () => {
    const client = await connect()

    expect(await call(client, 'getTotals', { year: 2026 })).toEqual(['{"year":2026,"total":5}', false])
    expect(await call(client, 'getById', { input: 'a' })).toEqual(['"a"', false])

    const [invalid, isError] = await call(client, 'getTotals', { year: 'x' })

    expect(isError).toBe(true)
    expect(invalid).toContain('- year: ')

    const stranger = await connect({})

    expect(await call(stranger, 'getTotals', { year: 2026 })).toEqual(['Sign in first.', true])
  })

  test('runs an action: its answer, the fields it refused, and what it said', async () => {
    const client = await connect()

    expect(await call(client, 'setStock', { sku: 'LAMP', stock: 7 })).toEqual(['{"sku":"LAMP","stock":7}', false])
    expect(stock).toBe(7)
    expect(await call(client, 'setStock', { sku: 'gone', stock: 1 })).toEqual([
      'The input was refused.\n- sku: No such product.',
      true,
    ])
    expect(await call(client, 'setStock', { sku: 'LAMP', stock: -1 })).toEqual([
      'Not that many left.\n{"left":7}',
      true,
    ])

    const [invalid, isError] = await call(client, 'setStock', { sku: 'L', stock: 'x' })

    expect(isError).toBe(true)
    expect(invalid).toContain('- sku: ')
    expect(invalid).toContain('- stock: ')
    expect(stock).toBe(7)
    expect(await call(client, 'clear')).toEqual(['Done.', false])
    expect(stock).toBe(0)
  })

  test("an action's guard answers before its body, and a tool is not read-only", async () => {
    const stranger = await connect({})

    stock = 3

    expect(await call(stranger, 'clear')).toEqual(['Sign in first.', true])
    expect(stock).toBe(3)

    const { tools } = await stranger.listTools()

    expect(tools.find((tool) => tool.name === 'setStock')).toMatchObject({
      annotations: { destructiveHint: false },
      inputSchema: { required: ['sku', 'stock'] },
    })
    expect(tools.find((tool) => tool.name === 'clear')?.annotations?.readOnlyHint).toBeUndefined()
  })

  test("an action's redirect is where it went next; its guard's is a refusal", async () => {
    const client = await connect()

    expect(await call(client, 'create')).toEqual(['The app went on to /products/9.', false])
    expect(await call(client, 'behindLogin')).toEqual(['The app sent this to /login.', true])
  })

  test('is told nothing of what broke', async () => {
    const logged = spyOn(console, 'error').mockImplementation(() => {})

    try {
      expect(await call(await connect(), 'broken')).toEqual(['Something went wrong.', true])
      expect(await call(await connect(), 'breaks')).toEqual(['Something went wrong.', true])
      expect(logged).toHaveBeenCalled()
    } finally {
      logged.mockRestore()
    }
  })

  test("another site's page cannot call it with a visitor's cookies", async () => {
    const response = await handle(
      new Request('http://shop.test/mcp', {
        method: 'POST',
        body: '{}',
        headers: { cookie: 'session=1', 'sec-fetch-site': 'cross-site', origin: 'https://evil.test' },
      }),
    )

    expect(response!.status).toBe(403)
  })
})
