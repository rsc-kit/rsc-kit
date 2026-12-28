/**
 * What a route.ts may return, and fetchApi, which reads its type.
 */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { fetchApi, json } from '../../src/routes'
import { apiAnswer } from '../../src/routeSchema'

describe('a handler answers', () => {
  test('its data, as JSON', async () => {
    const response = apiAnswer({ id: 1, at: new Date(0) }, 'GET')

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toContain('application/json')
    expect(await response.json()).toEqual({ id: 1, at: '1970-01-01T00:00:00.000Z' })
    expect(await apiAnswer(null, 'GET').json()).toBeNull()
  })

  test('its data with a status and headers, through json()', async () => {
    const response = apiAnswer(json({ id: 1 }, { status: 201, headers: { Location: '/api/orders/1' } }), 'POST')

    expect([response.status, response.headers.get('Location'), await response.json()]).toEqual([
      201,
      '/api/orders/1',
      { id: 1 },
    ])
  })

  test("its own Response as it is, another class's too", () => {
    const own = new Response('x', { status: 201 })
    const other = { [Symbol.toStringTag]: 'Response' }

    expect(apiAnswer(own, 'GET')).toBe(own)
    expect(apiAnswer(other, 'GET') as unknown).toBe(other)
  })

  test('nothing, or a body on its own: an error that names the handler', () => {
    expect(() => apiAnswer(undefined, 'GET in app/api/x/route')).toThrow('GET in app/api/x/route returned nothing')
    expect(() => apiAnswer(new Blob(['x']), 'GET')).toThrow('returned a body on its own')
    expect(() => apiAnswer(new ReadableStream(), 'GET')).toThrow('returned a body on its own')
  })
})

describe('fetchApi', () => {
  const fetched = spyOn(globalThis, 'fetch')

  afterEach(() => fetched.mockReset())

  test('is fetch, with json sent as the body', async () => {
    fetched.mockImplementation((async () => Response.json({ ok: 1 })) as never)

    await fetchApi('/api/orders' as never)
    await fetchApi('/api/orders' as never, { method: 'POST', json: { title: 'x' }, headers: { 'X-Key': 'k' } } as never)

    expect(fetched.mock.calls[0]).toEqual(['/api/orders', {}])

    const [, init] = fetched.mock.calls[1] as [string, RequestInit]

    expect(init.body).toBe('{"title":"x"}')
    expect(Object.keys(init).sort()).toEqual(['body', 'headers', 'method'])
    expect(Object.fromEntries(new Headers(init.headers))).toEqual({ 'content-type': 'application/json', 'x-key': 'k' })
  })
})
