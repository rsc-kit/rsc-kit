// A url whose params the page's schema refuses, on a built app read through
// createTestApp: the not-found page, and nothing left unhandled when only generateMetadata read the params.
//
// Built in a child process, as mcp.build.test.ts builds, and asked in another:
// an unhandled rejection is a process's.

import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
let root = ''
let said: {
  answers: Record<string, { status: number; served: string | null; notFound: boolean; fromBuild: boolean }>
  watched: Record<string, string[]>
  rejections: string[]
}

const schema = `const only = (id: string) => ({
  '~standard': {
    version: 1 as const,
    vendor: 'test',
    validate: (value: any) => (value.id === id ? { value } : { issues: [{ message: 'expected ' + id, path: ['id'] }] }),
  },
})
export const params = only('new')
`

const files = {
  'app/layout.tsx': 'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
  'app/page.tsx': `export const refreshOn = ['home']
export default function P() { return <main>home</main> }
`,
  'app/not-found.tsx': 'export default function N() { return <h1>no such page</h1> }\n',
  // Only generateMetadata reads the params.
  'app/items/[id]/page.tsx': `${schema}
export async function generateMetadata({ params }: any) { return { title: (await params).id } }
export default function P() { return <p>Item</p> }
`,
  // The page does, inside a boundary.
  'app/read/[id]/page.tsx': `import { Suspense } from 'react'
${schema}
async function Name({ params }: any) { return <b>{(await params).id}</b> }
export default function P({ params }: any) {
  return <Suspense fallback={<i>Loading</i>}><Name params={params} /></Suspense>
}
`,
}

const probe = `
const rejections = []
process.on('unhandledRejection', (error) => rejections.push(String(error)))

const { createTestApp } = await import(${JSON.stringify(join(packageRoot, 'src/testing.ts'))})
const app = await createTestApp({ root: process.env.APP_ROOT, build: false })
const agents = { browser: 'Mozilla/5.0 Chrome/140.0 Safari/537.36', crawler: 'Googlebot/2.1' }
const answers = {}

for (const path of ['/items/bad', '/read/bad', '/read/new', '/']) {
  for (const [who, agent] of Object.entries(agents)) {
    const res = await app.fetch(path, { headers: { 'User-Agent': agent, Accept: 'text/html' } })
    const html = await res.text()

    answers[who + ' ' + path] = {
      status: res.status,
      served: res.headers.get('x-rsc-kit'),
      notFound: html.includes('no such page'),
      fromBuild: html.includes('from the build'),
    }
  }
}

const watched = await app.watched('/')

await new Promise((done) => setTimeout(done, 50))
console.log('SAID' + JSON.stringify({ answers, watched, rejections }))
process.exit(0)
`

beforeAll(() => {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })
  root = mkdtempSync(join(packageRoot, '.tmp', 'refused-'))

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

  const built = Bun.spawnSync(['bun', join(packageRoot, 'src/build-rsc-vite.ts')], {
    cwd: packageRoot,
    env: {
      ...process.env,
      RSC_PROJECT_ROOT: root,
      RSC_OUT_DIR: join(root, '.rsc-kit'),
      RSC_VITE_CONFIG: join(root, 'vite.rsc.config.mjs'),
    },
  })

  expect(built.exitCode, built.stdout.toString() + built.stderr.toString()).toBe(0)

  // Where Nitro's server has its stored pages. Written here by hand: core has no
  // Nitro to build with, and examples/app's tests read the real ones.
  mkdirSync(join(root, '.output/server/rsc-static'), { recursive: true })
  writeFileSync(
    join(root, '.output/server/rsc-static/index.html'),
    '<html><body><main>home, from the build</main></body></html>',
  )

  const ran = Bun.spawnSync(['bun', '-e', probe], {
    cwd: packageRoot,
    env: { ...process.env, NODE_ENV: 'production', APP_ROOT: root },
  })
  const line = ran.stdout
    .toString()
    .split('\n')
    .find((l) => l.startsWith('SAID'))

  expect(line, ran.stdout.toString() + ran.stderr.toString()).toBeDefined()
  said = JSON.parse(line!.slice(4))
}, 60_000)

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true })
})

test('a refusal only generateMetadata read is not an unhandled rejection', () => {
  expect(said.rejections).toEqual([])
})

test('the url is answered by not-found.tsx, for a browser and a crawler', () => {
  for (const path of ['/items/bad', '/read/bad']) {
    for (const who of ['browser', 'crawler']) {
      expect(said.answers[`${who} ${path}`]).toMatchObject({ status: 404, notFound: true })
    }
  }

  expect(said.answers['browser /read/new']).toMatchObject({ status: 200, notFound: false })
})

test('a page the build stored is answered from the build', () => {
  expect(said.answers['browser /']).toMatchObject({ status: 200, served: 'stored', fromBuild: true })
})

test('watched() still renders, so a stored page has its names', () => {
  expect(said.watched).toEqual({ page: ['home'] })
})
