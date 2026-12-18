// A kept page belongs to the host it was rendered for.
//
// Behind a proxy every tenant arrives at one url - the proxy's name for this
// process - and the visitor's host is a header. The page cache keyed on the
// url alone, so the second tenant was served the first's page; and it matched
// the page by path alone, so a tenant's page was kept on the say-so of the
// page the site's own host has at that path.
import { beforeAll, expect, test } from 'bun:test'
import { createRscHandler } from '../../src/host'
import { buildFixtureOnce, bundlePath } from './goHost'

let handler: (revalidate: Record<string, number>) => (request: Request) => Promise<Response | null>

beforeAll(async () => {
  await buildFixtureOnce()

  const engine = await import(bundlePath)

  engine.installHostFn(async () => ({ display: 'Ada' }))

  const manifest = engine.manifest()

  handler = (revalidate) =>
    createRscHandler({
      engine,
      manifest: {
        ...manifest,
        routes: manifest.routes.map((r: { component: string }) => ({ ...r, revalidate: revalidate[r.component] })),
      },
    } as never)
}, 120_000)

const seen = async (handle: (request: Request) => Promise<Response | null>, url: string, host?: string) => {
  const response = await handle(new Request(url, { headers: host ? { 'x-forwarded-host': host } : {} }))
  const html = ((await response?.text()) ?? '').replace(/<!--.*?-->/g, '')

  return {
    kit: response?.headers.get('x-rsc-kit'),
    kept: /s-maxage/.test(response?.headers.get('cache-control') ?? ''),
    tenant: /Tenant [^<]*/.exec(html)?.[0] ?? null,
  }
}

test('behind a proxy, one tenant is never served the page kept for another', async () => {
  const handle = handler({ 'app/[domain]/page': 60, 'app/page': 60 })

  expect((await seen(handle, 'http://internal.lb/', 'acme.fixture.test')).tenant).toBe('Tenant acme')
  expect((await seen(handle, 'http://internal.lb/', 'globex.fixture.test')).tenant).toBe('Tenant globex')
  expect((await seen(handle, 'http://internal.lb/', 'fixture.test')).tenant).toBeNull()

  // And each is kept for its own host.
  const again = await seen(handle, 'http://internal.lb/', 'acme.fixture.test')

  expect(again).toMatchObject({ kit: 'cached', tenant: 'Tenant acme' })
})

test("a tenant's page is not kept because the site's own page at that path is", async () => {
  const handle = handler({ 'app/page': 60 })

  expect((await seen(handle, 'https://acme.fixture.test/')).kept).toBe(false)
  expect(await seen(handle, 'https://acme.fixture.test/')).toMatchObject({ kept: false, tenant: 'Tenant acme' })
})

// The ?_rsc= key is a short hash of the X-RSC* headers, and a header nobody
// reads is free text to make it come out as an honest navigation's: a request
// for one region of the page, padded until it hashed to a plain navigation's
// key, was kept and served as that navigation's answer.
test('only the shapes the router asks a whole page in are kept', async () => {
  const { payloadKey } = await import('../../src/js/payloadKey')
  const handle = handler({ 'app/page': 60 })
  const version = (await handle(new Request('https://fixture.test/')))!.headers.get('x-rsc-version') ?? ''
  const asked = async (headers: Record<string, string>) => {
    const response = await handle(new Request(`https://fixture.test/?_rsc=${payloadKey(headers)}`, { headers }))

    await response?.arrayBuffer()

    return /s-maxage/.test(response?.headers.get('cache-control') ?? '')
  }
  const honest = { 'X-RSC': '1', 'X-RSC-Version': version }

  expect(await asked(honest)).toBe(true)
  expect(await asked({ ...honest, 'x-rsc-zzzz': 'padding' })).toBe(false)
  expect(await asked({ ...honest, 'X-RSC-Revalidate': 'page' })).toBe(false)
})

test('two payloads at one url and key are still two entries', async () => {
  const { payloadShape } = await import('../../src/pageCache')
  const shape = (headers: Record<string, string>) =>
    payloadShape(new Request('https://fixture.test/?_rsc=same', { headers }))

  expect(shape({ 'X-RSC': '1', 'X-RSC-Segments': 'app/layout' })).not.toBe(shape({ 'X-RSC': '1' }))
  // A prefetch is the navigation it stands in for.
  expect(shape({ 'X-RSC': '1', 'X-RSC-Prefetch': '1' })).toBe(shape({ 'X-RSC': '1' }))
  expect(shape({})).toBe('')
})
