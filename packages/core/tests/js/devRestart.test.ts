/**
 * What makes the dev server start again.
 *
 * The route table is generated in config(), which runs once. A page that did
 * not exist when the server started is not in it - and the file is right
 * there on disk, which is a confusing thing to be told.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rscKit } from '../../src/vite'

type Listener = (file: string) => void

interface Server {
  added: string[]
  listeners: Record<string, Listener[]>
  restarts: number
  restarted: Promise<unknown>
  emit(event: string, file: string): Promise<unknown>
}

let root: string
let server: Server

async function serve(extra: object = {}): Promise<Server> {
  const plugins = rscKit({
    projectRoot: root,
    sourceDir: join(root, 'src'),
    outDir: join(root, '.rsc-kit'),
    ...extra,
  }) as Array<{
    name?: string
    config?: (config: object, env: object) => unknown
    configureServer?: { order?: string; handler: (server: unknown) => void }
  }>
  const main = plugins.find((p) => p?.name === 'rsc-kit')!

  await main.config!({}, { command: 'serve', mode: 'development' })

  const fake: Server = {
    added: [],
    listeners: {},
    restarts: 0,
    restarted: Promise.resolve(),
    emit(event, file) {
      for (const listener of fake.listeners[event] ?? []) listener(file)

      return fake.restarted
    },
  }

  main.configureServer!.handler({
    middlewares: { use() {} },
    watcher: {
      add: (path: string) => fake.added.push(path),
      on: (event: string, listener: Listener) => {
        ;(fake.listeners[event] ??= []).push(listener)
      },
    },
    config: { logger: { info() {} }, cacheDir: join(root, 'node_modules/.vite') },
    // A real restart loads vite.config.ts again.
    restart: () => {
      fake.restarts++
      rscKit({ projectRoot: root, sourceDir: join(root, 'src'), outDir: join(root, '.rsc-kit') })

      return fake.restarted
    },
  })

  return fake
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'rsc-dev-restart-'))
  mkdirSync(join(root, 'src/app'), { recursive: true })
  writeFileSync(
    join(root, 'src/app/layout.tsx'),
    'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
  )
  writeFileSync(join(root, 'src/app/page.tsx'), 'export default function P() { return <main>hi</main> }\n')
  server = await serve()
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('the dev server starts again', () => {
  test('when a page appears', () => {
    server.emit('add', join(root, 'src/app/orders/page.tsx'))

    expect(server.restarts).toBe(1)
  })

  // Left out, a new route.ts answered 404, and a deleted one took every page down with it.
  test.each(['api/orders/route.ts', 'robots.ts', 'sitemap.ts', 'llms.ts', 'robots.txt', 'orders/orders.section.tsx'])(
    'when %s appears',
    (file) => {
      server.emit('add', join(root, 'src/app', file))
      expect(server.restarts).toBe(1)
    },
  )

  test('when a route.ts goes', () => {
    server.emit('unlink', join(root, 'src/app/api/orders/route.ts'))

    expect(server.restarts).toBe(1)
  })

  test("not for a component of the app's own beside a page, or a sitemap.ts below the root", () => {
    server.emit('add', join(root, 'src/app/orders/table.tsx'))
    server.emit('add', join(root, 'src/app/orders/sitemap.ts'))
    server.emit('add', join(root, 'src/lib/route-names.ts'))

    expect(server.restarts).toBe(0)
  })

  test('not when a page is edited', () => {
    server.emit('change', join(root, 'src/app/page.tsx'))

    expect(server.restarts).toBe(0)
  })

  // Each is read once, as the server starts: added to a page that was there, it did nothing.
  test.each([
    'export const params = schema',
    'export const refreshOn = () => []',
    'export { names as refreshOn }',
    "export const metadata = { title: 'Hi' }",
    'export async function generateStaticParams() { return [] }',
    'export const revalidate = 60',
  ])('when a page that was there says %s', (line) => {
    const page = join(root, 'src/app/page.tsx')

    writeFileSync(page, `const names = () => []\n${line}\nexport default function P() { return <main>hi</main> }\n`)
    server.emit('change', page)
    expect(server.restarts).toBe(1)

    // And once: the next save of the same exports is an ordinary edit.
    server.emit('change', page)
    expect(server.restarts).toBe(1)
  })

  test('when a route.ts answers one more method', async () => {
    const route = join(root, 'src/app/api/orders/route.ts')

    mkdirSync(join(root, 'src/app/api/orders'), { recursive: true })
    writeFileSync(route, 'export const GET = () => new Response()\n')
    server = await serve()
    writeFileSync(route, 'export const GET = () => new Response("edited")\n')
    server.emit('change', route)
    expect(server.restarts).toBe(0)

    writeFileSync(route, 'export const GET = () => new Response()\nexport const POST = GET\n')
    server.emit('change', route)
    expect(server.restarts).toBe(1)
  })

  test('not in the middle of an edit that does not parse, or for an export nothing reads', () => {
    const page = join(root, 'src/app/page.tsx')

    writeFileSync(page, 'export const params = \nexport default function P( {')
    server.emit('change', page)
    writeFileSync(page, 'export const size = 4\nexport default function P() { return <main>hi</main> }\n')
    server.emit('change', page)

    expect(server.restarts).toBe(0)
  })

  test('not for any other file at the project root', () => {
    server.emit('change', join(root, 'package.json'))
    server.emit('add', join(root, 'notes.json'))

    expect(server.restarts).toBe(0)
  })
})

describe('the dev middleware', () => {
  test("is registered before every other plugin's", () => {
    // Nitro's dev handler, listed first in an app's config, answered
    // /manifest.webmanifest itself - the page router's 404, or a 500 from a
    // page that could not render for that url - so this never saw it.
    const plugins = rscKit({
      projectRoot: root,
      sourceDir: join(root, 'src'),
      outDir: join(root, '.rsc-kit'),
    }) as Array<{
      name?: string
      configureServer?: { order?: string }
    }>

    expect(plugins.find((p) => p?.name === 'rsc-kit')!.configureServer!.order).toBe('pre')
  })
})
