// An app with no pages: `--api`. The same scaffold with route.ts files where
// the pages were, and none of what only a page has.

import type { Flags, Options, Validation } from './options.js'

/**
 * What --api decides, and a flag that is only about pages refused by name
 * rather than ignored. Validation, env, a database, sign-in and the host are
 * still asked, or taken from their flags.
 */
export function apiFlags(flags: Flags): Flags {
  if (!flags.api) {
    if (flags.mcp)
      throw new Error('--mcp goes with --api. Other apps add it by hand: https://docs.rsc-kit.dev/guides/ai-tools')

    return flags
  }

  const against: [boolean | undefined, string][] = [
    [flags.tailwind, '--tailwind'],
    [flags.shadcn, '--shadcn'],
    [flags.compiler !== undefined && flags.compiler !== 'none', `--compiler=${flags.compiler}`],
    [flags.pwa, '--pwa'],
    [flags.csp, '--csp'],
    [flags.press, '--press'],
    [flags.tenants, '--tenants'],
    [flags.init, '--init'],
    [flags.kit !== undefined, '--kit'],
  ]
  const refused = against.find(([is]) => is)?.[1]

  if (refused) throw new Error(`--api is an app with no pages: it cannot take ${refused}.`)

  return { ...flags, tailwind: false, shadcn: false, compiler: 'none', pwa: false, csp: false }
}

const SCHEMAS: Record<Exclude<Validation, 'none'>, { imports: string; searchParams: string; body: string }> = {
  zod: {
    imports: "import * as z from 'zod'",
    searchParams: "z.object({ name: z.string().min(1).default('world') })",
    body: 'z.object({ name: z.string().min(1) })',
  },
  valibot: {
    imports: "import * as v from 'valibot'",
    searchParams: "v.object({ name: v.optional(v.pipe(v.string(), v.minLength(1)), 'world') })",
    body: 'v.object({ name: v.pipe(v.string(), v.minLength(1)) })',
  },
  arktype: {
    imports: "import { type } from 'arktype'",
    searchParams: `type({ name: "string > 0 = 'world'" })`,
    body: "type({ name: 'string > 0' })",
  },
}

const HEALTH = `// GET /api/health. The build answers it once and the server sends that answer.
// Read the database here, after \`await connection()\` from
// @rsc-kit/core/request, for one that says whether the app can reach it.
export function GET() {
  return { ok: true }
}
`

// Its caller is anyone until it says otherwise, which is the first thing to know about it.
const MCP = `import { answerTools } from '@rsc-kit/core/mcp'

// POST /mcp is the address an AI app is given. It offers every route that
// exports \`mcp\`, to anyone. Check who is calling before you offer more:
// https://docs.rsc-kit.dev/guides/ai-tools/#who-is-calling
export const POST = (request: Request) => answerTools(request)
`

const MCP_TYPE = "import type { McpRoute } from '@rsc-kit/core/mcp'\n"

// With no schema to say what the query takes, the tool takes nothing.
const mcpTool = (o: Options): string => `// Offers GET to AI apps as a tool, get_greetings. See app/mcp/route.ts.
export const mcp = { GET: { description: '${o.validation === 'none' ? 'Say hello' : 'Greet someone by name'}' } } satisfies McpRoute

`

/** One route with everything a route has: a query, a body, and what refuses each. */
function greetings(o: Options): string {
  if (o.validation === 'none') {
    return `import { refuse } from '@rsc-kit/core/action'
import { json } from '@rsc-kit/core/routes'
${o.mcp ? MCP_TYPE : ''}
${o.mcp ? mcpTool(o) : ''}// GET /api/greetings?name=Ada
export async function GET(_request: Request, { searchParams }: RouteContext<'/api/greetings'>) {
  const name = (await searchParams).get('name') ?? 'world'

  return { greeting: \`Hello, \${name}\` }
}

// POST /api/greetings {"name":"Ada"}
export async function POST(request: Request) {
  const body = (await request.json()) as { name?: unknown } | null

  if (typeof body?.name !== 'string' || !body.name) {
    refuse('name is required', undefined, { status: 422 })
  }

  return json({ greeting: \`Hello, \${body.name}\` }, { status: 201 })
}
`
  }

  const { imports, searchParams, body } = SCHEMAS[o.validation]

  return `import { json } from '@rsc-kit/core/routes'
${o.mcp ? MCP_TYPE : ''}${imports}

// A query that does not match answers 400, and a body 422, each naming the
// field, before the handler runs.
export const searchParams = ${searchParams}
export const body = ${body}

${o.mcp ? mcpTool(o) : ''}// GET /api/greetings?name=Ada
export async function GET(_request: Request, { searchParams }: RouteContext<'/api/greetings'>) {
  const { name } = await searchParams

  return { greeting: \`Hello, \${name}\` }
}

// POST /api/greetings {"name":"Ada"}
export async function POST(_request: Request, { body }: RouteContext<'/api/greetings'>) {
  const { name } = await body

  return json({ greeting: \`Hello, \${name}\` }, { status: 201 })
}
`
}

export function apiFiles(o: Options): [string, string][] {
  return [
    [`${o.sourceDir}/app/api/health/route.ts`, HEALTH],
    [`${o.sourceDir}/app/api/greetings/route.ts`, greetings(o)],
    ...(o.mcp ? ([[`${o.sourceDir}/app/mcp/route.ts`, MCP]] as [string, string][]) : []),
  ]
}

/** The cases in tests/app.test.ts: the body of its describe. */
export function apiTests(o: Options): string {
  const same = (actual: string, expected: string) =>
    o.host === 'node' ? `assert.deepEqual(${actual}, ${expected})` : `expect(${actual}).toEqual(${expected})`

  return `  const post = (body: unknown) =>
    app.fetch('/api/greetings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  test('is up', async () => {
    const res = await app.fetch('/api/health')

    ${same('res.status', '200')}
    ${same('await res.json()', '{ ok: true }')}
  })

  test('greets who the query names', async () => {
    const res = await app.fetch('/api/greetings?name=Ada')

    ${same('await res.json()', "{ greeting: 'Hello, Ada' }")}
  })

  test('takes a body, and refuses one with no name', async () => {
    ${same("(await post({ name: 'Ada' })).status", '201')}
    ${same('(await post({})).status', '422')}
  })
${o.mcp ? mcpTest(o) : ''}`
}

const mcpTest = (o: Options): string => `
  test('offers its tools to an AI app', async () => {
    const res = await app.fetch('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    })

    ${o.host === 'node' ? 'assert.match(await res.text(), /get_greetings/)' : "expect(await res.text()).toContain('get_greetings')"}
  })
`

/** What the README says goes where. */
export const apiPlaces = (o: Options): string => `    ${o.sourceDir}/app/api/health/route.ts       GET /api/health
    ${o.sourceDir}/app/api/greetings/route.ts    GET and POST /api/greetings
${o.mcp ? `    ${o.sourceDir}/app/mcp/route.ts              the tools AI apps can use\n` : ''}    ${o.sourceDir}/lib/                          shared modules
`
