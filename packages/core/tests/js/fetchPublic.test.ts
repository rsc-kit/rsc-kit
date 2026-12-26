import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  type FetchPublicOptions,
  fetchPublic,
  fetchReaching,
  isPublicAddress,
  isPublicUrl,
  type Reach,
} from '../../src/fetchPublic'

let server: Server
let origin: string
let seen: { url: string; headers: Record<string, unknown>; body: string }[] = []

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = ''

    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      seen.push({ url: request.url!, headers: request.headers, body })

      if (request.url === '/hop') return response.writeHead(302, { location: '/ok' }).end()
      if (request.url === '/loop') return response.writeHead(302, { location: '/loop' }).end()
      if (request.url === '/nowhere') return response.writeHead(302, { location: 'http://' }).end()
      if (request.url === '/inside') return response.writeHead(302, { location: 'http://private.test/' }).end()
      if (request.url === '/away') {
        return response.writeHead(302, { location: `http://other.test:${new URL(origin).port}/ok` }).end()
      }
      if (request.url === '/zip') return response.writeHead(200, { 'content-encoding': 'gzip' }).end('x')
      if (request.url === '/empty') return response.writeHead(204).end()
      if (request.url === '/slow') return void response.write('a')
      if (request.url === '/endless') {
        const timer = setInterval(() => response.write('x'.repeat(1000)), 1)

        return void response.on('close', () => clearInterval(timer))
      }

      response.writeHead(200, { 'content-type': 'text/plain' }).end(`hello ${body}`)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://site.test:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.closeAllConnections()
  server.close()
})

/** Names that lead to this machine, and one that leads to a private address: what is tested is the rule, not DNS. */
const reach: Reach = {
  url: (url) => url.hostname.endsWith('.test'),
  address: (address) => address === '127.0.0.1',
  lookup: (host, _options, done) =>
    done(
      null,
      host === 'private.test'
        ? [{ address: '10.0.0.5', family: 4 }]
        : host === 'both.test'
          ? [
              { address: '127.0.0.1', family: 4 },
              { address: '10.0.0.5', family: 4 },
            ]
          : [{ address: '127.0.0.1', family: 4 }],
    ),
}
const get = (path: string, options: FetchPublicOptions = {}) => fetchReaching(origin + path, options, reach)

describe('an address', () => {
  test.each([
    ['8.8.8.8', true],
    ['172.32.0.1', true],
    ['100.128.0.1', true],
    ['2606:4700::1111', true],
    ['::ffff:8.8.8.8', true],
    ['64:ff9b::808:808', true],
    ['0.0.0.0', false],
    ['10.1.2.3', false],
    ['100.64.0.1', false],
    ['127.0.0.1', false],
    ['169.254.169.254', false],
    ['172.16.0.1', false],
    ['192.168.1.1', false],
    ['198.18.0.1', false],
    ['224.0.0.1', false],
    ['255.255.255.255', false],
    ['::', false],
    ['::1', false],
    ['::ffff:10.0.0.1', false],
    ['::ffff:7f00:1', false],
    ['64:ff9b::a00:1', false],
    ['fc00::1', false],
    ['fd12:3456::1', false],
    ['fe80::1', false],
    ['fe80::1%en0', false],
    ['ff02::1', false],
    ['2001::1', false],
    ['2001:db8::1', false],
    ['2002:a00:1::', false],
    ['nonsense', false],
    ['', false],
  ])('%s is public: %p', (address, answer) => expect(isPublicAddress(address)).toBe(answer))
})

test('a url is public by its words: https, to a name on the internet', () => {
  expect(isPublicUrl(new URL('https://example.com/a.png'))).toBe(true)

  for (const url of [
    'http://example.com',
    'https://localhost',
    'https://localhost.',
    'https://a.localhost',
    'https://db.internal',
    'https://printer.local',
    'https://intranet',
    'https://10.0.0.1',
    'https://0x7f.1',
    'https://2130706433',
    'https://8.8.8.8',
    'https://[::1]',
    'https://ada:pw@example.com',
  ]) {
    expect(isPublicUrl(new URL(url))).toBe(false)
  }
})

describe('fetching', () => {
  test('answers a Response, with where it ended up', async () => {
    const response = await get('/ok')

    expect([response.status, response.url, response.headers.get('content-type'), await response.text()]).toEqual([
      200,
      `${origin}/ok`,
      'text/plain',
      'hello ',
    ])
    expect((await get('/empty')).status).toBe(204)
  })

  test('sends a body', async () => {
    expect(await (await get('/post', { method: 'post', body: 'día' })).text()).toBe('hello día')
  })

  test('a name that leads to a private address is refused, and never asked', async () => {
    seen = []

    for (const name of ['private.test', 'both.test']) {
      const error = await get('', {}).then(() =>
        fetchReaching(origin.replace('site.test', name), {}, reach).catch((thrown: unknown) => thrown),
      )

      expect(error).toMatchObject({ code: 'address' })
    }

    expect(seen).toHaveLength(2)
  })

  test('a url the rules refuse is never looked up', async () => {
    await expect(fetchPublic('https://127.0.0.1/')).rejects.toMatchObject({ code: 'address' })
    await expect(fetchPublic('http://example.com/')).rejects.toMatchObject({ code: 'address' })
  })

  test('something that is not a url is refused as any other address, a redirect to one too', async () => {
    for (const address of ['not an address', '', 'https://'])
      await expect(fetchPublic(address)).rejects.toMatchObject({ name: 'FetchPublicError', code: 'address' })

    await expect(get('/nowhere')).rejects.toMatchObject({ code: 'address' })
  })

  test('follows a redirect, checking where each leads', async () => {
    expect((await get('/hop')).url).toBe(`${origin}/ok`)
    await expect(get('/inside')).rejects.toMatchObject({ code: 'address' })
    await expect(get('/loop')).rejects.toMatchObject({ code: 'redirect' })
    await expect(get('/hop', { redirects: 0 })).rejects.toMatchObject({ code: 'redirect' })
    await expect(get('/hop', { method: 'POST', body: '' })).rejects.toMatchObject({ code: 'redirect' })
  })

  test('a redirect to another host is not handed the first one’s credentials', async () => {
    seen = []
    await get('/away', { headers: { authorization: 'Bearer a', cookie: 'b=c', 'x-kept': '1' } })

    expect(seen[0]!.headers).toMatchObject({ authorization: 'Bearer a', cookie: 'b=c' })
    expect(seen[1]!.headers).toMatchObject({ 'x-kept': '1' })
    expect(seen[1]!.headers).not.toHaveProperty('authorization')
    expect(seen[1]!.headers).not.toHaveProperty('cookie')
  })

  test('too much is refused, whether or not it said how much', async () => {
    await expect(get('/ok', { maxBytes: 3 })).rejects.toMatchObject({ code: 'size' })
    await expect(get('/endless', { maxBytes: 5000 })).rejects.toMatchObject({ code: 'size' })
  })

  test('a compressed answer nobody asked for is refused', async () => {
    await expect(get('/zip')).rejects.toMatchObject({ code: 'encoding' })
  })

  test('one time limit covers the lookup and the body', async () => {
    await expect(get('/slow', { timeout: 100 })).rejects.toMatchObject({ name: 'TimeoutError' })
    await expect(fetchReaching(origin, { timeout: 100 }, { ...reach, lookup: () => {} })).rejects.toMatchObject({
      name: 'TimeoutError',
    })
  })

  test('a rule vouches for a place, wherever it leads, and leaves the rest to the checks', async () => {
    const here = origin.replace('site.test', '127.0.0.1')
    const allow = (url: URL) => url.pathname === '/ok' || 'public'

    expect((await fetchPublic(`${here}/ok`, { allow })).url).toBe(`${here}/ok`)
    await expect(fetchPublic(`${here}/hop`, { allow })).rejects.toMatchObject({ code: 'address' })
    await expect(fetchPublic('https://example.com/', { allow: () => false })).rejects.toMatchObject({ code: 'address' })
    await expect(fetchPublic(here, { allow: (async () => true) as never })).rejects.toMatchObject({ code: 'address' })
    // Vouched for is not unlimited: the other limits hold.
    await expect(fetchPublic(`${here}/endless`, { allow: () => true, maxBytes: 5000 })).rejects.toMatchObject({
      code: 'size',
    })
    expect(await (await fetchPublic(`${here}/hop`, { allow: () => true })).text()).toBe('hello ')
  })

  test("the caller's signal stops it", async () => {
    await expect(get('/ok', { signal: AbortSignal.abort(new Error('left')) })).rejects.toThrow('left')
  })
})
