// The stylesheet a build writes has a stand-in for each web font, whether the
// file went through the build or sits in public/.
//
// Built in a child process, as mcp.build.test.ts builds.

import { afterAll, beforeAll, expect, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
const fontsource = join(packageRoot, '../../examples/app/node_modules/@fontsource-variable')
const geist = join(fontsource, 'geist/files/geist-latin-wght-normal.woff2')
const cyrillic = join(fontsource, 'geist/files/geist-cyrillic-wght-normal.woff2')
const made: string[] = []

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

interface Built {
  sheets: Map<string, string>
  /** Every stylesheet a built file names. */
  named: Set<string>
}

async function build(pageCss: string, second = geist): Promise<Built> {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })

  const root = mkdtempSync(join(packageRoot, '.tmp', 'fonts-'))
  const files = {
    'package.json': '{ "type": "module" }',
    'src/app/layout.tsx':
      'import "./styles.css"\nexport default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
    'src/app/page.tsx': 'export default function P() { return <main>home</main> }\n',
    'src/app/other/page.tsx': 'import "./other.css"\nexport default function P() { return <main>other</main> }\n',
    'src/app/other/other.css': pageCss,
    'src/app/styles.css': `@font-face { font-family: 'Built'; font-weight: 100 900; src: url('./built.woff2') format('woff2'); }
@font-face { font-family: 'Second'; font-weight: 100 900; src: url('./second.woff2') format('woff2'); }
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
  cpSync(second, join(root, 'src/app/second.woff2'))
  cpSync(geist, join(root, 'public/fonts/brand.woff2'))

  const child = Bun.spawn(['bun', join(packageRoot, 'src/build-rsc-vite.ts')], {
    cwd: packageRoot,
    env: {
      ...process.env,
      RSC_PROJECT_ROOT: root,
      RSC_OUT_DIR: root,
      RSC_VITE_CONFIG: join(root, 'vite.rsc.config.mjs'),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])

  expect(await child.exited, out + err).toBe(0)

  const sheets = new Map<string, string>()
  const named = new Set<string>()

  for (const file of readdirSync(root, { recursive: true, encoding: 'utf-8' })) {
    if (file.startsWith('src') || !/\.(?:css|m?js|json|html)$/.test(file)) continue

    const text = readFileSync(join(root, file), 'utf-8')

    if (file.endsWith('.css')) sheets.set(basename(file), text)
    else for (const [name] of text.matchAll(/[\w.-]+-[\w-]{8,}\.css/g)) named.add(name)
  }

  return { sheets, named }
}

const plain = 'main { color: red; }\n'
let first: Built
let again: Built
let heavier: Built
let redrawn: Built

beforeAll(async () => {
  ;[first, again, heavier, redrawn] = await Promise.all([
    build(plain),
    build(plain),
    build('main { font-weight: 850; }\n'),
    build(plain, cyrillic),
  ])
}, 90_000)

const withFonts = ({ sheets }: Built) => [...sheets].filter(([, css]) => css.includes('Built'))

test('a font from the build and one from public/ each get a stand-in in the built css', () => {
  expect(withFonts(first).length).toBeGreaterThan(0)

  for (const [, css] of withFonts(first)) {
    expect(css).toMatch(/font-family:"?Built"?,\s*"Built Fallback"/)
    expect(css).toMatch(/font-family:"?Brand"?,\s*"Brand Fallback"/)
    expect(css).toMatch(/"Built Fallback";src:local\("Arial"\)/)
    expect(css).toMatch(/"Brand Fallback";src:local\("Times New Roman"\)/)
  }
})

// A stylesheet is kept for a year under its name. 0.77.0 added the stand-ins
// after the name was made, so an app that upgraded kept being served the old one.
test('a stylesheet whose stand-ins changed has another name, though its own css is the same', () => {
  const [before] = withFonts(first)
  const [after] = withFonts(heavier)

  expect(after[1]).not.toBe(before[1])
  expect(after[0]).not.toBe(before[0])
})

test('a stylesheet whose font file changed has another name', () => {
  expect(withFonts(redrawn)[0][0]).not.toBe(withFonts(first)[0][0])
})

test('the same css builds to the same names', () => {
  expect([...again.sheets]).toEqual([...first.sheets])
})

test('every stylesheet the build names is one it wrote', () => {
  for (const { sheets, named } of [first, heavier]) {
    expect(named.size).toBeGreaterThan(0)
    for (const name of named) expect(sheets.has(name), name).toBe(true)
  }
})
