// An app of route.ts files and no page: it builds, with no browser runtime
// and no React DOM in the server, and an empty app is still refused.
//
// Built in a child process, as mcp.build.test.ts builds.

import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
const made: string[] = []

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

function build(files: Record<string, string>) {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })

  const root = mkdtempSync(join(packageRoot, '.tmp', 'api-'))

  made.push(root)
  mkdirSync(join(root, 'src/app'), { recursive: true })

  for (const [name, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, 'src', name)), { recursive: true })
    writeFileSync(join(root, 'src', name), source)
  }

  writeFileSync(join(root, 'package.json'), '{ "type": "module" }')
  writeFileSync(
    join(root, 'vite.rsc.config.mjs'),
    `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}

export default { plugins: [rscKit({ sourceDir: ${JSON.stringify(join(root, 'src'))} })] }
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

/** The JavaScript a build wrote, leaving out the source. */
function written(root: string): { file: string; code: string }[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.m?js$/.test(file) && !file.startsWith('src'))
    .map((file) => ({ file, code: readFileSync(join(root, file), 'utf8') }))
}

const hello = { 'app/api/hello/route.ts': 'export const GET = () => Response.json({ ok: true })\n' }
const page = {
  'app/layout.tsx': 'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
  'app/page.tsx': 'export default function P() { return <main>home</main> }\n',
}

/** The files that turn a page into html, or run it in a browser: React DOM's two halves. */
const rendering = (root: string) =>
  written(root)
    .filter(({ file, code }) => !file.startsWith('dist/rsc/') && /hydrateRoot|renderToReadableStream/.test(code))
    .map(({ file }) => file)

test('route.ts files alone build, and nothing that renders is in it', () => {
  const { root, exitCode, out } = build(hello)

  expect(out).not.toContain('No routes under')
  expect(exitCode).toBe(0)

  expect(written(root).some(({ code }) => code.includes('ok: true'))).toBe(true)
  expect(rendering(root)).toEqual([])
}, 60_000)

test('a page beside them brings the rendering back', () => {
  const { root, exitCode } = build({ ...hello, ...page })

  expect(exitCode).toBe(0)
  // One for the server, one for the browser.
  expect(rendering(root).length).toBeGreaterThanOrEqual(2)
}, 60_000)

test('an app with neither is refused, naming both', () => {
  const { exitCode, out } = build({})

  expect(exitCode).not.toBe(0)
  expect(out).toContain('A directory with a page.tsx or a route.ts in it is a route')
}, 60_000)
