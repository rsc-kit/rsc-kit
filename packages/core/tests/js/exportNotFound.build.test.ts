/**
 * A static host answers a url it has no file for with /404.html. not-found.tsx
 * is not a route, so an export left it out and said nothing.
 *
 * Built in child processes with Vite itself, as in exportWithoutNitro.build.test.ts.
 */
import { afterAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
const vite = join(dirname(createRequire(join(packageRoot, 'package.json')).resolve('vite/package.json')), 'bin/vite.js')
const made: string[] = []

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const LAYOUT = 'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n'
const NOT_FOUND = 'export default function N() { return <main>nothing here</main> }\n'

async function exported(files: Record<string, string>, options = '') {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })

  const root = mkdtempSync(join(packageRoot, '.tmp', 'export-404-'))

  made.push(root)

  const all: Record<string, string> = {
    'src/app/layout.tsx': LAYOUT,
    'src/app/page.tsx': 'export default function P() { return <main>home</main> }\n',
    'vite.config.mjs': `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}

export default { plugins: [rscKit({ projectRoot: ${JSON.stringify(root)}, output: 'export', typecheck: false, ${options} })] }
`,
    ...files,
  }

  for (const [name, contents] of Object.entries(all)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), contents)
  }

  const env: Record<string, string | undefined> = { ...process.env, NODE_ENV: 'production' }

  delete env.RSC_WITHOUT_NITRO
  delete env.RSC_OUTPUT
  delete env.RSC_OUT_DIR

  const built = Bun.spawn(['bun', '--bun', vite, 'build'], { cwd: root, env, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    new Response(built.stdout).text(),
    new Response(built.stderr).text(),
    built.exited,
  ])
  const page = join(root, 'dist/404.html')

  return {
    out: stdout + stderr,
    code,
    dist: join(root, 'dist'),
    html: existsSync(page) ? readFileSync(page, 'utf-8') : null,
  }
}

test('the root not-found.tsx is exported as 404.html, or the build says why not', async () => {
  const [plain, interactive, own, perRequest, nested] = await Promise.all([
    exported({ 'src/app/not-found.tsx': NOT_FOUND }),
    exported(
      {
        'src/app/where.tsx': `'use client'\nimport { usePathname } from ${JSON.stringify(join(packageRoot, 'src/js/usePathname.ts'))}\nexport function Where() { return <p>at[{usePathname()}]</p> }\n`,
        'src/app/not-found.tsx':
          "import { Where } from './where'\nexport default function N() { return <main>nothing here<Where /></main> }\n",
      },
      'contentSecurityPolicy: {}',
    ),
    exported({ 'src/app/not-found.tsx': NOT_FOUND, 'public/404.html': '<p>the app wrote this</p>' }),
    exported({
      'src/app/not-found.tsx':
        "import { cookies } from '@rsc-kit/core/request'\nexport default async function N() { return <main>{(await cookies()).get('who')?.value}</main> }\n",
    }),
    exported({ 'src/app/docs/not-found.tsx': NOT_FOUND }),
  ])

  // Inside its layout, and not one of the site's pages.
  expect(plain.code, plain.out).toBe(0)
  expect(plain.out).toContain('Exported 1 page to dist')
  expect(plain.out).toContain('Exported 404.html from not-found.tsx')
  expect(plain.html).toMatch(/<html>.*<main>nothing here<\/main>/s)
  expect(plain.html).not.toContain('rsc-kit:payload')
  expect(existsSync(join(plain.dist, '404.rsc'))).toBe(false)

  // Shown at every missing url, so it names no url of its own and boots from
  // an asset: the url it is shown at has no payload.
  expect(interactive.code, interactive.out).toBe(0)
  expect(interactive.html).toMatch(/<p>at\[(<!-- -->)*\]<\/p>/)
  expect(interactive.html).toContain('http-equiv="Content-Security-Policy"')
  const payload = /<meta name="rsc-kit:payload" content="\/([^"]+)" data-layouts="app\/layout"/.exec(
    interactive.html!,
  )?.[1]
  expect(payload).toBeDefined()
  expect(readFileSync(join(interactive.dist, payload!), 'utf-8')).toContain('nothing here')

  expect(own.code, own.out).toBe(0)
  expect(own.html).toBe('<p>the app wrote this</p>')
  expect(own.out).toContain('404.html is public/404.html, not not-found.tsx')

  // The site's pages are all fine, so it is exported and the gap is said.
  expect(perRequest.code, perRequest.out).toBe(0)
  expect(perRequest.html).toBeNull()
  expect(perRequest.out).toMatch(/No 404\.html: not-found\.tsx .*cookies/)

  expect(nested.code, nested.out).toBe(0)
  expect(nested.html).toBeNull()
}, 120_000)
