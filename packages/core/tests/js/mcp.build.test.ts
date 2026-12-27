// The build's side of answerTools(): the app's own /mcp route is given every
// tool the app offers, and one that cannot be offered fails the build rather
// than the first AI app.
//
// Built in a child process, as declaredActions.build.test.ts builds.

import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
const made: string[] = []

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const mcp = JSON.stringify(join(packageRoot, 'src/mcp.ts'))
const client = JSON.stringify(join(packageRoot, 'src/action.ts'))

const files = {
  'app/layout.tsx': 'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
  'app/page.tsx': 'export default function P() { return <main>home</main> }\n',
  'app/mcp/route.ts': `import { answerTools } from ${mcp}
export const POST = (request: Request) => answerTools(request, { caller: request.headers.get('x-caller') })
`,
  'app/api/products/route.ts': `export const mcp = { GET: { description: 'List the products' } }
export async function GET(request: Request) { return Response.json([request.headers.get('x-caller')]) }
`,
  'queries.ts': `'use server'
import { toolCaller } from ${mcp}
import { createActionClient } from ${client}
export const getTotals = createActionClient().public().query(async () => [5, await toolCaller()], { mcp: { description: 'The totals' } })
`,
}

function build(over: Record<string, string> = {}, option = '') {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })

  const root = mkdtempSync(join(packageRoot, '.tmp', 'mcp-'))

  made.push(root)

  for (const [name, source] of Object.entries({ ...files, ...over })) {
    mkdirSync(dirname(join(root, 'src', name)), { recursive: true })
    writeFileSync(join(root, 'src', name), source)
  }

  writeFileSync(join(root, 'package.json'), '{ "name": "shop", "version": "1.2.3", "type": "module" }')
  writeFileSync(
    join(root, 'vite.rsc.config.mjs'),
    `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}

export default { plugins: [rscKit({ sourceDir: ${JSON.stringify(join(root, 'src'))}${option} })] }
`,
  )

  const proc = Bun.spawnSync(['bun', join(packageRoot, 'src/build-rsc-vite.ts')], {
    cwd: packageRoot,
    env: {
      ...process.env,
      RSC_PROJECT_ROOT: root,
      RSC_OUT_DIR: root,
      RSC_VITE_CONFIG: join(root, 'vite.rsc.config.mjs'),
    },
  })

  return { root, exitCode: proc.exitCode, out: proc.stdout.toString() + proc.stderr.toString() }
}

test('the bundle answers /mcp with the tools the app offers, as the caller it names', () => {
  const { root, exitCode, out } = build()

  expect(exitCode, out).toBe(0)

  const probe = `
const engine = await import(${JSON.stringify(join(root, 'dist/rsc/index.js'))})
const request_ = await import(${JSON.stringify(join(packageRoot, 'src/request.ts'))})
const api = engine.manifest().apis.find((a) => a.name === 'app/mcp/route')
const ask = async (method, params) => {
  const request = new Request('http://shop.test/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', 'x-caller': 'ada' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const response = await request_.withRequest({ url: request.url, headers: {} }, () => engine.handleApiRoute('app/mcp/route', request, {}, 'POST', async (route, path, init) => Response.json({ route, path, init })))
  const text = await response.text()
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)).result
}
console.log('PROBE' + JSON.stringify({
  api,
  tools: (await ask('tools/list', {})).tools.map((t) => t.name).sort(),
  route: (await ask('tools/call', { name: 'get_products', arguments: {} })).content[0].text,
  query: (await ask('tools/call', { name: 'getTotals', arguments: {} })).content[0].text,
}))
process.exit(0)
`
  const ran = Bun.spawnSync(['bun', '-e', probe], { cwd: packageRoot })
  const line = ran.stdout
    .toString()
    .split('\n')
    .find((l) => l.startsWith('PROBE'))

  expect(line, ran.stderr.toString()).toBeDefined()

  const found = JSON.parse(line!.slice('PROBE'.length))

  expect(found.api).toMatchObject({ methods: ['POST'] })
  expect(found.tools).toEqual(['getTotals', 'get_products'])
  expect(JSON.parse(found.route)).toEqual({
    route: 'app/api/products/route',
    path: '/api/products',
    init: { method: 'GET' },
  })
  expect(JSON.parse(found.query)).toEqual([5, 'ada'])
}, 60_000)

test('a tool that says nothing of itself fails the build, named with its file', () => {
  const { exitCode, out } = build({
    'app/api/products/route.ts': 'export const mcp = { GET: {} }\nexport const GET = () => Response.json([])\n',
  })

  expect(exitCode, out).not.toBe(0)
  expect(out).toContain('app/api/products/route.ts (GET) offers an MCP tool with no description')
}, 60_000)

test('a rate limit on a method the file does not answer fails the build, named with its file', () => {
  const { exitCode, out } = build({
    'app/api/products/route.ts': `import { limiter, memoryStore } from ${JSON.stringify(join(packageRoot, 'src/rateLimit.ts'))}
export const mcp = { GET: { description: 'x' } }
export const rateLimit = { POST: limiter({ name: 'x', max: 1, windowMs: 1000, store: memoryStore() }) }
export const GET = () => Response.json([])
`,
  })

  expect(exitCode, out).not.toBe(0)
  expect(out).toContain('app/api/products/route: export const rateLimit names POST, which the file does not answer')
}, 60_000)

test('the option this replaced says what to write instead', () => {
  const { exitCode, out } = build({}, ', mcp: true')

  expect(exitCode).not.toBe(0)
  expect(out).toContain('src/app/mcp/route.ts')
}, 60_000)

test('an app that offers none is built without the table, or the package behind it', () => {
  const { root, exitCode, out } = build({ 'app/mcp/route.ts': 'export const POST = () => new Response("mine")\n' })

  expect(exitCode, out).toBe(0)

  const built = Bun.spawnSync(['grep', '-rl', 'createMcpHandler', join(root, 'dist/rsc')]).stdout.toString()

  expect(built).toBe('')
}, 60_000)
