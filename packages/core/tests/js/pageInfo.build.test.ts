// A page's `pageInfo` at build time: one written where nothing reads it fails
// the build instead of being ignored, and the pages' own become the hook's type.
//
// Built in a child process, as mcp.build.test.ts builds.

import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
const made: string[] = []

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const files = {
  'app/layout.tsx': 'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
  'app/page.tsx': 'export default function P() { return <main>home</main> }\n',
  'app/live/page.tsx': `export const pageInfo = { liveOnly: true }
export default function P() { return <main>live</main> }
`,
}

function build(over: Record<string, string> = {}) {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })

  const root = mkdtempSync(join(packageRoot, '.tmp', 'info-'))

  made.push(root)

  for (const [name, source] of Object.entries({ ...files, ...over })) {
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

test('a page that exports it is in the generated types, and one that does not is not', () => {
  const { root, exitCode, out } = build()

  expect(exitCode, out).toBe(0)

  const types = readFileSync(join(root, '.rsc-kit/rsc-routes.d.ts'), 'utf-8')

  expect(types).toMatch(/import type \{ pageInfo as info0 \} from "[^"]*app\/live\/page"/)
  expect(types).toMatch(/pageInfo: \{\s*"\/live": typeof info0\s*\}/)
}, 60_000)

test('one in a layout, or in a "use client" page, fails the build and names the file', () => {
  const { exitCode, out } = build({
    'app/live/layout.tsx':
      'export const pageInfo = { liveOnly: true }\nexport default function L({ children }: any) { return children }\n',
    'app/client/page.tsx':
      '"use client"\nexport const pageInfo = { liveOnly: true }\nexport default function P() { return <main>client</main> }\n',
  })

  expect(exitCode).not.toBe(0)
  expect(out).toContain('pageInfo cannot be read here')
  expect(out).toMatch(/app\/live\/layout\.tsx: only a page's is read/)
  expect(out).toMatch(/app\/client\/page\.tsx: a "use client" page cannot hand it to the server/)
}, 60_000)
