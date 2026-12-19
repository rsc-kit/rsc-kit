import { expect, test } from 'bun:test'
import { requestUrl } from '../../src/requestUrl'
import { requestClientIp, withRequest } from '../../src/request'

test("a request's url is parsed once, however many times it is asked for", () => {
  const request = new Request('http://localhost/shop?page=2')

  expect(requestUrl(request)).toBe(requestUrl(request))
  expect(requestUrl(request).searchParams.get('page')).toBe('2')
  expect(requestUrl(new Request(request.url))).not.toBe(requestUrl(request))
})

test("the visitor's address is read only when something asks for it", async () => {
  let reads = 0
  const request = new Request('http://localhost/')

  Object.defineProperty(request, 'ip', {
    get: () => {
      reads++

      return '203.0.113.9'
    },
  })

  await withRequest(request, async () => {
    expect(reads).toBe(0)
    expect(requestClientIp()).toBe('203.0.113.9')
    expect(requestClientIp()).toBe('203.0.113.9')
  })

  expect(reads).toBe(1)
})
