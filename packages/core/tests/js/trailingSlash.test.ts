// `/about/` is `/about`: a page has one url, and the other spelling is sent
// to it rather than answered with a second copy.

import { beforeAll, describe, expect, test } from 'bun:test'
import { createRscHandler, withoutTrailingSlash } from '../../src/host'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('trailingSlash.test.ts')

let ask: (path: string, init?: RequestInit) => Promise<Response | null>

beforeAll(async () => {
  const { buildFixtureOnce, bundlePath } = await import('./fixtureBuild')

  await buildFixtureOnce()

  const engine: any = await import(bundlePath)
  const handle = createRscHandler({ engine, manifest: engine.manifest() } as never)

  ask = (path, init) => handle(new Request(path.startsWith('http') ? path : `https://fixture.test${path}`, init))
})

describe('withoutTrailingSlash', () => {
  test.each([
    ['/about/', '/about'],
    ['/projects/a///', '/projects/a'],
    ['/about', null],
    ['/', null],
    ['//', null],
    // Another site's name in the path is never a url a browser reads as one.
    ['//evil.example/', '/evil.example'],
    ['////evil.example//', '/evil.example'],
  ])('%s', (from, to) => {
    expect(withoutTrailingSlash(from)).toBe(to)
  })
})

describe('a page asked for with a trailing slash', () => {
  test('is sent to its own url for good, with the query', async () => {
    const res = await ask('/admin/?tab=users&tab=teams')

    expect(res?.status).toBe(308)
    expect(res?.headers.get('location')).toBe('/admin?tab=users&tab=teams')
  })

  test('HEAD as GET', async () => {
    const res = await ask('/admin/', { method: 'HEAD' })

    expect(res?.status).toBe(308)
    expect(res?.headers.get('location')).toBe('/admin')
  })

  test('without the slash it is the page', async () => {
    expect((await ask('/admin'))?.status).toBe(200)
  })

  test('the root is the root', async () => {
    expect((await ask('/'))?.status).toBe(200)
  })

  test("a tenant's url is the one the visitor typed, without the segment its host adds", async () => {
    const res = await ask('https://acme.fixture.test/settings/')

    expect(res?.status).toBe(308)
    expect(res?.headers.get('location')).toBe('/settings')
  })

  test('a payload is answered where it was asked', async () => {
    const res = await ask('/admin/', { headers: { 'X-RSC': 'true' } })

    expect(res?.status).toBe(200)
  })

  test('a url no page answers is not redirected to a 404', async () => {
    const res = await ask('/nothing-here/at/all/')

    expect(res?.status ?? 404).toBe(404)
  })
})
