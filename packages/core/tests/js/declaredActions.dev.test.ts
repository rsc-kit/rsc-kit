/**
 * The dev server's side of declared actions: an export of a "use server"
 * module nobody declared is said as the server starts, and again when a save
 * adds one - before anything calls it, not first when the build fails.
 *
 * A real dev server in a child process, as the build tests run theirs.
 */
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
const made: string[] = []

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

function scratch(prefix: string): string {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })

  const dir = mkdtempSync(join(packageRoot, '.tmp', prefix))

  made.push(dir)

  return dir
}

test('the dev server names an undeclared action on start, and one a save adds', async () => {
  const app = scratch('devwarn-app-')
  const root = scratch('devwarn-')

  mkdirSync(join(app, 'app'), { recursive: true })
  writeFileSync(
    join(app, 'app/layout.tsx'),
    'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
  )
  writeFileSync(
    join(app, 'app/page.tsx'),
    "import * as a from '../actions'\nexport default function P() { return <main>{Object.keys(a).length}</main> }\n",
  )
  writeFileSync(
    join(app, 'actions.ts'),
    `'use server'
import { createActionClient } from ${JSON.stringify(join(packageRoot, 'src/action.ts'))}
export const ok = createActionClient().public().handler(async () => 1)
export async function getSession(id: string) { return id }
`,
  )
  writeFileSync(
    join(root, 'dev.mjs'),
    `import { appendFileSync } from 'node:fs'
import { createLogger, createServer } from 'vite'
import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}

const said = []
const logger = createLogger('info')
const warn = logger.warn
logger.warn = (message, options) => { said.push(String(message)); warn(message, options) }

const until = async (n) => {
  for (let waited = 0; said.filter((m) => m.includes('not declared')).length < n && waited < 15000; waited += 50) {
    await new Promise((r) => setTimeout(r, 50))
  }
}

const server = await createServer({
  root: ${JSON.stringify(root)},
  configFile: false,
  customLogger: logger,
  plugins: [rscKit({ sourceDir: ${JSON.stringify(app)}, projectRoot: ${JSON.stringify(root)} })],
  server: { port: 0, strictPort: false },
})
await server.listen()
await until(1)
appendFileSync(${JSON.stringify(join(app, 'actions.ts'))}, 'export async function leak() { return 2 }\\n')
await until(2)
await server.close()
console.log('SAID ' + JSON.stringify(said.filter((m) => m.includes('not declared'))))
process.exit(0)
`,
  )

  const proc = Bun.spawn(['bun', join(root, 'dev.mjs')], { cwd: packageRoot, stdout: 'pipe', stderr: 'pipe' })
  const out = await new Response(proc.stdout).text()

  await proc.exited

  const said = JSON.parse(/^SAID (.*)$/m.exec(out)?.[1] ?? '[]') as string[]

  expect(said).toHaveLength(2)
  expect(said[0]).toContain('getSession is not declared an action')
  expect(said[0]).not.toContain(' ok')
  expect(said[1]).toContain('getSession, leak are not declared actions')
}, 60_000)
