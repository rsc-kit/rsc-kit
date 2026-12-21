/**
 * An export is files, so it builds with no nitro() in the config: the server
 * Nitro would build around them is one nothing runs. And what the export
 * publishes is the site alone - the build's own client bundle and stored
 * pages stay out of dist/, and the marker a deploy reads is in .output/,
 * where it is when Nitro is there.
 *
 * Built in a child process with Vite itself, not build-rsc-vite.ts: that one
 * says RSC_WITHOUT_NITRO for the engine's fixtures, and this is the build an
 * app runs. One plugin-rsc build per process (fixtureBuild.ts) is the other
 * reason.
 */
import { afterAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
const made: string[] = []

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

test('an export builds with no nitro(), and dist/ holds the site and nothing of the build', () => {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })

  const root = mkdtempSync(join(packageRoot, '.tmp', 'export-no-nitro-'))

  made.push(root)
  mkdirSync(join(root, 'src/app/about'), { recursive: true })
  writeFileSync(
    join(root, 'src/app/layout.tsx'),
    'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
  )
  writeFileSync(join(root, 'src/app/page.tsx'), 'export default function P() { return <main>home</main> }\n')
  writeFileSync(join(root, 'src/app/about/page.tsx'), 'export default function P() { return <main>about</main> }\n')
  writeFileSync(
    join(root, 'vite.config.mjs'),
    `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}

export default { plugins: [rscKit({ projectRoot: ${JSON.stringify(root)}, output: 'export', typecheck: false })] }
`,
  )

  const vite = join(
    dirname(createRequire(join(packageRoot, 'package.json')).resolve('vite/package.json')),
    'bin/vite.js',
  )
  const env: Record<string, string | undefined> = { ...process.env, NODE_ENV: 'production' }

  delete env.RSC_WITHOUT_NITRO
  delete env.RSC_OUTPUT
  delete env.RSC_OUT_DIR

  const built = Bun.spawnSync(['bun', '--bun', vite, 'build'], { cwd: root, env })
  const out = built.stdout.toString() + built.stderr.toString()

  expect(out).not.toContain('no nitro() plugin')
  expect(built.exitCode, out).toBe(0)
  expect(out).toContain('Exported 2 pages to dist')

  const dist = join(root, 'dist')

  expect(readFileSync(join(dist, 'index.html'), 'utf-8')).toContain('home')
  expect(readFileSync(join(dist, 'about/index.html'), 'utf-8')).toContain('about')
  expect(existsSync(join(dist, 'about/index.rsc'))).toBe(true)
  expect(readdirSync(join(dist, 'assets')).some((name) => name.endsWith('.js'))).toBe(true)
  // The build's own directories were here once: dist/client and a
  // dist/server of stored pages, published with the site.
  expect(existsSync(join(dist, 'client'))).toBe(false)
  expect(existsSync(join(dist, 'server'))).toBe(false)
  expect(existsSync(join(dist, 'rsc-kit.json'))).toBe(false)

  expect(JSON.parse(readFileSync(join(root, '.output/rsc-kit.json'), 'utf-8'))).toMatchObject({
    output: 'export',
    dir: 'dist',
  })
  expect(existsSync(join(root, '.output/server'))).toBe(false)
}, 120_000)
