// X-Forwarded-Host and -Proto are a proxy's word only from a proxy: this
// machine, or wherever RSC_TRUST_FORWARDED=1 says one is in front.

import { afterEach, expect, test } from 'bun:test'
import { clientAddress, forwarded, forwardedTrusted, trustedHops } from '../../src/request'
import { originAllowed } from '../../src/host'

function from(ip: string | undefined, headers: Record<string, string>): Request {
  const request = new Request('http://internal:3000/', { method: 'POST', headers })

  if (ip !== undefined) Object.defineProperty(request, 'ip', { value: ip })

  return request
}

afterEach(() => {
  delete process.env.RSC_TRUST_FORWARDED
})

test('believed from this machine, and from a request with no peer address', () => {
  for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1', undefined]) {
    expect(forwarded(from(ip, { 'x-forwarded-host': 'example.com' }), 'host')).toBe('example.com')
  }
})

test("a proxy that appends leaves the visitor's value on the left, and the one it wrote is read", () => {
  // From this machine: the proxy beside the renderer appended last.
  expect(
    forwarded(
      from('127.0.0.1', { 'x-forwarded-host': 'evil.test, example.com', 'x-forwarded-proto': 'http, https' }),
      'host',
    ),
  ).toBe('example.com')
  expect(forwarded(from('127.0.0.1', { 'x-forwarded-proto': 'http, https' }), 'proto')).toBe('https')

  // Two trusted proxies: the outer one's, second from the right.
  process.env.RSC_TRUST_FORWARDED = '2'
  const chained = from('10.0.0.2', { 'x-forwarded-host': 'evil.test, example.com, internal.lb' })

  expect(forwarded(chained, 'host')).toBe('example.com')

  // A proxy that replaces writes one value, and fewer hops than trusted is still a proxy's.
  expect(forwarded(from('10.0.0.2', { 'x-forwarded-host': 'example.com' }), 'host')).toBe('example.com')
})

test("a stranger's are not believed, until the deployment says a proxy is in front", () => {
  const request = from('203.0.113.9', { 'x-forwarded-host': 'evil.test', 'x-forwarded-proto': 'https' })

  expect(forwardedTrusted(request)).toBe(false)
  expect(forwarded(request, 'host')).toBeNull()
  expect(forwarded(request, 'proto')).toBeNull()

  process.env.RSC_TRUST_FORWARDED = '1'

  expect(forwarded(request, 'host')).toBe('evil.test')
})

test('an origin check compares against the host the request named, not one a stranger forwarded', () => {
  const headers = { origin: 'http://evil.test', host: 'internal:3000', 'x-forwarded-host': 'evil.test' }
  const url = new URL('http://internal:3000/')

  expect(originAllowed(from('203.0.113.9', headers), url)).toBe(false)
  expect(originAllowed(from('127.0.0.1', headers), url)).toBe(true)
})

test('RSC_TRUST_FORWARDED counts proxies: 1 or true is one, a number is that many, anything else none', () => {
  for (const [value, hops] of [
    ['1', 1],
    ['true', 1],
    ['2', 2],
    ['0', 0],
    ['yes', 0],
    ['', 0],
    ['-1', 0],
  ] as const) {
    process.env.RSC_TRUST_FORWARDED = value
    expect(trustedHops()).toBe(hops)
  }

  process.env.RSC_TRUST_FORWARDED = '2'

  expect(forwardedTrusted(from('203.0.113.9', {}))).toBe(true)
})

test('the client address is the hop the trusted proxy appended, not what the visitor wrote before it', () => {
  const request = from('10.0.0.2', { 'x-forwarded-for': '6.6.6.6, 198.51.100.4' })

  expect(clientAddress(request)).toBe('10.0.0.2')

  process.env.RSC_TRUST_FORWARDED = '1'

  expect(clientAddress(request)).toBe('198.51.100.4')
  expect(clientAddress(from('10.0.0.2', { 'x-real-ip': '198.51.100.5' }))).toBe('198.51.100.5')
  expect(clientAddress(from('10.0.0.2', {}))).toBe('10.0.0.2')
})
