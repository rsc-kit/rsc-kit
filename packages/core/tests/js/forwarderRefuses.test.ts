// What the fallback forwarder will not hand to the backend: the host-call
// endpoint however it is spelled, and the visitor's own X-RSC- headers.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { asksForHostCall, withoutProtocolHeaders } from '../../src/hostCalls'
import { buildFixtureOnce, bundlePath } from './goHost'

describe('the host-call endpoint, as a url a browser asked for', () => {
  const path = '/__rsc/host-call'

  test('is the path itself, and what is under it', () => {
    for (const url of ['/__rsc/host-call', '/__rsc/host-call/', '/__rsc/host-call/x']) {
      expect(asksForHostCall(url, path)).toBe(true)
    }
  })

  // Each of these reaches the endpoint through a backend's router - Laravel's
  // front controller takes /index.php/<path> as <path> - and each was forwarded.
  test('is every spelling a router resolves to it', () => {
    for (const url of [
      '/index.php/__rsc/host-call',
      '//__rsc/host-call',
      '/__rsc//host-call',
      '/x/../__rsc/host-call',
      '/./__rsc/host-call',
      '/__RSC/Host-Call',
      '/%5f%5frsc/host-call',
      '/__rsc%2Fhost-call',
      '/__rsc%252Fhost-call',
      '/__rsc\\host-call',
      '/__rsc/host-call;x',
      '/app/public/index.php/__rsc/host-call/',
    ]) {
      expect(asksForHostCall(url, path), url).toBe(true)
    }
  })

  test('is not a url that only looks like it', () => {
    for (const url of ['/', '/__rsc', '/__rsc/host-calls', '/__rsc-docs/host-call', '/docs/host-call', '/%E0%A4%A']) {
      expect(asksForHostCall(url, path), url).toBe(false)
    }
  })

  // The shortcut a request with nothing encoded takes must not miss a
  // spelling the full reading would catch.
  test('is caught whichever way it is spelled, and the shortcut only passes what is not', () => {
    for (const url of ['/%5F%5Frsc/host-call', '/__rsc;x/host-call', '/__rsc /host-call']) {
      expect(asksForHostCall(url, path), url).toBe(true)
    }

    for (const url of ['/shop/rsc/host-call', '/api/host-call', '/static']) {
      expect(asksForHostCall(url, path), url).toBe(false)
    }
  })

  test('follows a configured path', () => {
    expect(asksForHostCall('/index.php/internal/calls', '/internal/calls')).toBe(true)
    expect(asksForHostCall('/index.php/__rsc/host-call', '/internal/calls')).toBe(false)
  })
})

test("a forwarded request carries none of the visitor's X-RSC- headers", () => {
  const headers = new Headers({
    cookie: 'session=1',
    accept: 'text/html',
    'X-RSC-Draft': '1',
    'X-RSC-Prefetch': '1',
    'X-RSC-Renderer-Fallback': '1',
    'X-RSC-Proxied-By-Backend': '1',
    'X-RSC-Host-Secret': 'guess',
    'X-RSC-Client-Ip': '6.6.6.6',
    'X-RSC': '1',
  })

  withoutProtocolHeaders(headers)

  expect([...headers.keys()].sort()).toEqual(['accept', 'cookie'])
})

describe('a server with a backend to hand urls to', () => {
  let engine: {
    default: (request: Request) => Promise<Response>
    installBackendForward: (fn: ((request: Request) => Response) | null) => void
  }
  const forwarded: string[] = []

  beforeAll(async () => {
    await buildFixtureOnce()
    engine = await import(bundlePath)
    engine.installBackendForward((request) => {
      forwarded.push(new URL(request.url).pathname)

      return new Response('the backend answered')
    })
  }, 300_000)

  afterAll(() => engine.installBackendForward(null))

  test('does not hand it the host-call endpoint behind a front controller', async () => {
    const answer = await engine.default(
      new Request('http://x.test/index.php/__rsc/host-call', { method: 'POST', body: '{}' }),
    )

    expect(answer.status).toBe(404)
    expect(forwarded).toEqual([])
  })

  test('still hands it a url it owns', async () => {
    const answer = await engine.default(new Request('http://x.test/index.php/login/nowhere'))

    expect(await answer.text()).toBe('the backend answered')
  })
})
