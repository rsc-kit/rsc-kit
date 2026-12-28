// The stylesheet a build writes has a stand-in for each web font, whether the
// file went through the build or sits in public/.
//
// Built in a child process, as mcp.build.test.ts builds.

import { afterAll, expect, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
const geist = join(
  packageRoot,
  '../../examples/app/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2',
)
const made: string[] = []

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

test('a font from the build and one from public/ each get a stand-in in the built css', () => {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })

  const root = mkdtempSync(join(packageRoot, '.tmp', 'fonts-'))
  const files = {
    'package.json': '{ "type": "module" }',
    'src/app/layout.tsx':
      'import "./styles.css"\nexport default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
    'src/app/page.tsx': 'export default function P() { return <main>home</main> }\n',
    'src/app/styles.css': `@font-face { font-family: 'Built'; font-weight: 100 900; src: url('./built.woff2') format('woff2'); }
@font-face { font-family: 'Brand'; font-weight: 400; src: url('/fonts/brand.woff2') format('woff2'); }
body { font-family: 'Built', sans-serif; }
h1 { font-family: 'Brand', serif; }
`,
    'vite.rsc.config.mjs': `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}

export default {
  plugins: [rscKit({ sourceDir: ${JSON.stringify(join(root, 'src'))} })],
}
`,
  }

  made.push(root)

  for (const [name, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), source)
  }

  cpSync(geist, join(root, 'src/app/built.woff2'))
  cpSync(geist, join(root, 'public/fonts/brand.woff2'))

  const { exitCode, stdout, stderr } = Bun.spawnSync(['bun', join(packageRoot, 'src/build-rsc-vite.ts')], {
    cwd: packageRoot,
    env: {
      ...process.env,
      RSC_PROJECT_ROOT: root,
      RSC_OUT_DIR: root,
      RSC_VITE_CONFIG: join(root, 'vite.rsc.config.mjs'),
    },
  })

  expect(exitCode, stdout.toString() + stderr.toString()).toBe(0)

  const sheets = readdirSync(root, { recursive: true, encoding: 'utf-8' })
    .filter((file) => file.endsWith('.css') && !file.startsWith('src'))
    .map((file) => readFileSync(join(root, file), 'utf-8'))
    .filter((css) => css.includes('Built'))

  expect(sheets.length).toBeGreaterThan(0)

  for (const css of sheets) {
    expect(css).toMatch(/font-family:"?Built"?,\s*"Built Fallback"/)
    expect(css).toMatch(/font-family:"?Brand"?,\s*"Brand Fallback"/)
    expect(css).toMatch(/"Built Fallback";src:local\("Arial"\)/)
    expect(css).toMatch(/"Brand Fallback";src:local\("Times New Roman"\)/)
  }
}, 60_000)
