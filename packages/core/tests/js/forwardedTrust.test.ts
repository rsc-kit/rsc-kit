// X-Forwarded-Host and -Proto are a proxy's word only from a proxy: this
// machine, or wherever RSC_TRUST_FORWARDED=1 says one is in front.

import { afterEach, expect, test } from 'bun:test'
import { forwarded, forwardedTrusted } from '../../src/request'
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
    expect(forwarded(from(ip, { 'x-forwarded-host': 'example.com, proxy' }), 'host')).toBe('example.com')
  }
})

test('a stranger\'s are not believed, until the deployment says a proxy is in front', () => {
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
