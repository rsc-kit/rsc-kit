// Host calls over HTTP — the transport that lets a host in another language
// answer `rpc()` without implementing the socket framing.
//
// These assert on the request the transport sends and what it makes of the
// reply, against a fetch stand-in. The end of the wire is a Go server in
// github.com/rsc-kit/go; what is pinned here is the contract that server implements.

import { describe, expect, test } from 'bun:test'
import { backendHeaders, backendTarget, httpHostCalls } from '../../src/hostCalls'
import { withRequest, withResponseDraft } from '../../src/request'
import { withRevalidation } from '../../src/revalidate'
import { isActionValidationError } from '../../src/action'
import { withRedirect } from '../../src/redirect'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('hostCalls.test.ts')

type Captured = { url: string; init: RequestInit; headers: Record<string, string>; body: any }

function stub(reply: unknown, status = 200) {
  const seen: Captured[] = []

  const fetchImpl = (async (url: any, init: any) => {
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = String(v)
    seen.push({ url: String(url), init, headers, body: JSON.parse(String(init.body)) })

    return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }) as unknown as typeof fetch

  return { seen, fetchImpl }
}

const base = { endpoint: 'http://127.0.0.1:9999/__rsc/host-call', secret: 's3cret' }

describe('httpHostCalls', () => {
  test('posts the function name and args, and unwraps the result', async () => {
    const { seen, fetchImpl } = stub({ result: [{ id: 1 }] })
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    expect(await call('Orders.recent', 5, { open: true })).toEqual([{ id: 1 }])
    expect(seen[0].body).toEqual({ function: 'Orders.recent', args: [5, { open: true }] })
    expect(seen[0].init.method).toBe('POST')
    expect(seen[0].url).toBe(base.endpoint)
  })

  test('sends the shared secret, and refuses to be built without one', () => {
    const { fetchImpl } = stub({ result: null })
    expect(() => httpHostCalls({ ...base, secret: '', fetch: fetchImpl })).toThrow(/needs a secret/)
  })

  test('carries the secret on every call', async () => {
    const { seen, fetchImpl } = stub({ result: null })
    await httpHostCalls({ ...base, fetch: fetchImpl })('X.y')
    expect(seen[0].headers['x-rsc-host-secret']).toBe('s3cret')
  })

  // The point of forwarding: the backend's own session middleware reads its
  // cookie and finds the same user the page is being rendered for.
  test('forwards the render request cookie, so the call runs as that visitor', async () => {
    const { seen, fetchImpl } = stub({ result: 'ok' })
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    await withRequest(
      { url: 'http://app.test/orders', headers: { cookie: 'session=abc', authorization: 'Bearer t' } },
      () => call('Orders.recent'),
    )

    expect(seen[0].headers.cookie).toBe('session=abc')
    expect(seen[0].headers.authorization).toBe('Bearer t')
  })

  test('forwards nothing else — this POST describes itself', async () => {
    const { seen, fetchImpl } = stub({ result: 'ok' })
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    await withRequest(
      { url: 'http://app.test/x', headers: { cookie: 'a=1', 'x-forwarded-for': '9.9.9.9', 'content-length': '12' } },
      () => call('X.y'),
    )

    expect(seen[0].headers['x-forwarded-for']).toBeUndefined()
    expect(seen[0].headers['content-length']).toBeUndefined()
    expect(seen[0].headers['content-type']).toBe('application/json')
  })

  // The call comes from this renderer, the same address for every visitor:
  // a throttle keyed on Laravel's $request->ip() was one bucket for everyone.
  test('carries the address the server saw, never one the browser wrote', async () => {
    const { seen, fetchImpl } = stub({ result: 'ok' })
    const call = httpHostCalls({ ...base, fetch: fetchImpl })
    const arrived = new Request('http://app.test/login', { headers: { 'x-forwarded-for': '9.9.9.9' } })

    Object.defineProperty(arrived, 'ip', { value: '203.0.113.7' })

    await withRequest(arrived, () => call('X.y'))

    expect(seen[0].headers['x-rsc-client-ip']).toBe('203.0.113.7')
  })

  // A proxy appends the address it accepted the connection from, so the
  // leftmost hop is whatever the visitor sent: believed, it chose their own
  // address for every throttle behind Cloudflare or a load balancer.
  test('the hop a proxy of ours appended, counted from the right, never the one the visitor wrote', async () => {
    const { seen, fetchImpl } = stub({ result: 'ok' })
    const call = httpHostCalls({ ...base, fetch: fetchImpl })
    const before = process.env.RSC_TRUST_FORWARDED
    const chain = { 'x-forwarded-for': '6.6.6.6, 198.51.100.4, 10.0.0.1' }

    try {
      process.env.RSC_TRUST_FORWARDED = '1'
      await withRequest({ url: 'http://app.test/x', headers: chain }, () => call('X.y'))
      process.env.RSC_TRUST_FORWARDED = '2'
      await withRequest({ url: 'http://app.test/x', headers: chain }, () => call('X.y'))
      process.env.RSC_TRUST_FORWARDED = '5'
      await withRequest({ url: 'http://app.test/x', headers: chain }, () => call('X.y'))
    } finally {
      process.env.RSC_TRUST_FORWARDED = before ?? ''
    }

    expect(seen[0].headers['x-rsc-client-ip']).toBe('10.0.0.1')
    expect(seen[1].headers['x-rsc-client-ip']).toBe('198.51.100.4')
    // More proxies trusted than appended: the leftmost is still one of theirs.
    expect(seen[2].headers['x-rsc-client-ip']).toBe('6.6.6.6')
  })

  test('carries the page an action was posted from, as ASCII', async () => {
    const { postedFrom } = await import('../../src/request')
    const { seen, fetchImpl } = stub({ result: 'ok' })
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    await withRequest({ url: 'http://app.test/_rsc/action', headers: {} }, async () => {
      postedFrom({ url: 'https://app.test/caf%C3%A9/8?signature=abc', params: { slug: 'café' } })
      await call('X.y')
      postedFrom(null)
      await call('X.z')
    })

    expect(seen[0].headers['x-rsc-page']).toBe(
      '{"url":"https://app.test/caf%C3%A9/8?signature=abc","params":{"slug":"caf\\u00e9"}}',
    )
    expect(JSON.parse(seen[0].headers['x-rsc-page']!)).toEqual({
      url: 'https://app.test/caf%C3%A9/8?signature=abc',
      params: { slug: 'café' },
    })
    expect(seen[1].headers['x-rsc-page']).toBeUndefined()
  })

  // A render is several calls, and a session's flash lasts one request: the
  // id is how the backend keeps it for all of them and drops it at the next.
  test('carries one render id on every call a request makes, and none on an action', async () => {
    const { postedFrom } = await import('../../src/request')
    const { seen, fetchImpl } = stub({ result: 'ok' })
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    await withRequest({ url: 'http://app.test/login', headers: {} }, async () => {
      await call('X.a')
      await call('X.b')
    })
    await withRequest({ url: 'http://app.test/login', headers: {} }, async () => {
      await call('X.c')
      postedFrom({ url: 'https://app.test/login', params: {} })
      await call('X.d')
      postedFrom(null)
    })

    const [a, b, c, d] = seen.map((request) => request.headers['x-rsc-render'])

    expect(a).toMatch(/^[0-9a-f-]{36}$/)
    expect(b).toBe(a)
    expect(c).toMatch(/^[0-9a-f-]{36}$/)
    expect(c).not.toBe(a)
    expect(d).toBeUndefined()
  })

  test('carries no render id outside a request', async () => {
    const { seen, fetchImpl } = stub({ result: 'ok' })

    await httpHostCalls({ ...base, fetch: fetchImpl })('X.y')

    expect(seen[0].headers['x-rsc-render']).toBeUndefined()
  })

  // The call's own User-Agent is this runtime's: a backend logging who made a
  // request saw "Bun" for every visitor.
  test("carries the visitor's User-Agent beside the call's own", async () => {
    const { seen, fetchImpl } = stub({ result: 'ok' })

    await withRequest({ url: 'http://app.test/x', headers: { 'user-agent': 'Mozilla/5.0 (Visitor)' } }, () =>
      httpHostCalls({ ...base, fetch: fetchImpl })('X.y'),
    )

    expect(seen[0].headers['x-rsc-client-user-agent']).toBe('Mozilla/5.0 (Visitor)')
    expect(seen[0].headers['user-agent']).toBeUndefined()
  })

  test('no address when the server gave none', async () => {
    const { seen, fetchImpl } = stub({ result: 'ok' })

    await withRequest({ url: 'http://app.test/x', headers: { 'x-forwarded-for': '9.9.9.9' } }, () =>
      httpHostCalls({ ...base, fetch: fetchImpl })('X.y'),
    )

    expect(seen[0].headers['x-rsc-client-ip']).toBeUndefined()
  })

  // A build-time render has no visitor, and that is not a failure.
  test('outside a request it still calls, carrying no session', async () => {
    const { seen, fetchImpl } = stub({ result: 'built' })
    expect(await httpHostCalls({ ...base, fetch: fetchImpl })('X.y')).toBe('built')
    expect(seen[0].headers.cookie).toBeUndefined()
    expect(seen[0].headers['x-rsc-client-user-agent']).toBeUndefined()
  })

  test('a reported error becomes the thrown message, not the status code', async () => {
    const { fetchImpl } = stub({ error: 'Orders table is missing' }, 500)
    await expect(httpHostCalls({ ...base, fetch: fetchImpl })('Orders.recent')).rejects.toThrow(
      /Orders table is missing/,
    )
  })

  test('a non-JSON body says so rather than surfacing as a null result', async () => {
    const { fetchImpl } = stub('<html>502 Bad Gateway</html>')
    await expect(httpHostCalls({ ...base, fetch: fetchImpl })('X.y')).rejects.toThrow(/not JSON/)
  })

  test('an unreachable host names the endpoint', async () => {
    const fetchImpl = (async () => {
      throw new Error('connect ECONNREFUSED')
    }) as unknown as typeof fetch

    await expect(httpHostCalls({ ...base, fetch: fetchImpl })('X.y')).rejects.toThrow(
      /could not reach the host at http:\/\/127\.0\.0\.1:9999/,
    )
  })

  test('a host that never answers times out rather than hanging the render', async () => {
    const fetchImpl = ((_url: any, init: any) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')))
      })) as unknown as typeof fetch

    await expect(httpHostCalls({ ...base, fetch: fetchImpl, timeoutMs: 30 })('Slow.thing')).rejects.toThrow(
      /timed out after 30ms/,
    )
  })

  // The clock stopped at the headers. A backend that streams a batch sends
  // those before its first call runs, so one that then stalled held the
  // render for good - and so did a single call whose body never finished.
  test('the timeout covers the body, not only the headers', async () => {
    const stalled = (type: string) =>
      (async () =>
        new Response(new ReadableStream({ start() {} }), {
          headers: { 'content-type': type },
        })) as unknown as typeof fetch
    const single = httpHostCalls({ ...base, fetch: stalled('application/json'), timeoutMs: 30 })
    const batch = httpHostCalls({ ...base, fetch: stalled('application/x-ndjson'), timeoutMs: 30 })

    await expect(single('Slow.thing')).rejects.toThrow(/timed out after 30ms/)
    await expect(Promise.all([batch('A.slow'), batch('B.slow')])).rejects.toThrow(/timed out after 30ms/)
  })

  test('a streamed batch keeps the answers that arrived before it stalled', async () => {
    const fetchImpl = (async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"index":0,"status":200,"result":"quick"}\n'))
          },
        }),
        { headers: { 'content-type': 'application/x-ndjson' } },
      )) as unknown as typeof fetch
    const call = httpHostCalls({ ...base, fetch: fetchImpl, timeoutMs: 30 })
    const [quick, slow] = await Promise.allSettled([call('A.quick'), call('B.slow')])

    expect(quick).toEqual({ status: 'fulfilled', value: 'quick' })
    expect(slow.status).toBe('rejected')
  })

  test('a batch whose answer is lost part-way fails its calls, rather than nobody', async () => {
    const fetchImpl = (async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.error(new Error('ECONNRESET'))
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    await expect(Promise.all([call('A'), call('B')])).rejects.toThrow(/lost its answer part-way: ECONNRESET/)
  })

  // Parity with the socket channel, where a reply may report what it dirtied.
  test('a reply may report what it invalidated', async () => {
    const { fetchImpl } = stub({ result: 'ok', revalidate: ['orders', 'page'] })
    const seen: string[][] = []

    await httpHostCalls({ ...base, fetch: fetchImpl, onRevalidate: (t) => seen.push(t) })('Orders.create')
    expect(seen).toEqual([['orders', 'page']])
  })

  // Without this the host reports what it dirtied, nothing listens, and the
  // browser is told nothing — the page shows stale data with no error anywhere.
  test('with no handler given, a reported target is marked on the engine', async () => {
    const { fetchImpl } = stub({ result: 'ok', revalidate: ['orders'] })

    const { taken } = await withRevalidation(async (take) => {
      await httpHostCalls({ ...base, fetch: fetchImpl })('Orders.create')

      return { taken: take() }
    })

    expect(taken).toEqual(['orders'])
  })

  // A refusal is an answer, not a failure — the same distinction the socket
  // protocol draws with its validation_errors frame.
  test('a refusal is raised as a validation error, not as a failed call', async () => {
    const { fetchImpl } = stub({ validationErrors: { name: ['Already taken.'] } }, 422)

    try {
      await httpHostCalls({ ...base, fetch: fetchImpl })('Orders.create')
      throw new Error('should have thrown')
    } catch (error) {
      expect(isActionValidationError(error)).toBe(true)
      expect((error as { errors: Record<string, string[]> }).errors).toEqual({
        name: ['Already taken.'],
      })
    }
  })

  test('a refused read in a page answers 422 and says which call refused which fields', async () => {
    // In a page there is no form to hand the fields to: the status is what
    // the page answers with, and the message is what the log says.
    const { fetchImpl } = stub({ validationErrors: { sort: ['Unknown sort.'], '': ['Bad filter.'] } }, 422)
    const error = (await httpHostCalls({ ...base, fetch: fetchImpl })('Products.search').catch((e) => e)) as Error & {
      refusalStatus?: number
    }

    expect(isActionValidationError(error)).toBe(true)
    expect(error.refusalStatus).toBe(422)
    expect(error.message).toBe('Host call "Products.search" refused its input: sort, (the input as a whole)')
  })

  test('a refusal wins over an error field, so fields are never lost', async () => {
    const { fetchImpl } = stub({ validationErrors: { name: ['Required.'] }, error: 'Validation failed' }, 422)

    try {
      await httpHostCalls({ ...base, fetch: fetchImpl })('Orders.create')
      throw new Error('should have thrown')
    } catch (error) {
      expect(isActionValidationError(error)).toBe(true)
    }
  })

  // Everything the socket protocol can answer, the same way it answers it.
  test('a redirect is raised as a redirect, not returned as data', async () => {
    const { fetchImpl } = stub({ redirect: '/login' })

    const taken = await withRedirect(async (get) => {
      await httpHostCalls({ ...base, fetch: fetchImpl })('Session.check').catch(() => {})

      return get()
    })

    expect(taken?.location).toBe('/login')
    expect(taken?.status).toBe(307)
  })

  test('what a redirecting reply revalidated is marked before the redirect is raised', async () => {
    // Rsc::revalidate('all') then a redirect in PHP: a team switch. Raised
    // first, the mark never happened and the layout kept the old team.
    const { fetchImpl } = stub({ redirect: '/admin', revalidate: ['all'] })

    const taken = await withRevalidation(async (take) => {
      await httpHostCalls({ ...base, fetch: fetchImpl })('Teams.switch').catch(() => {})

      return take()
    })

    expect(taken).toEqual(['all'])
  })

  test('a redirect may choose its status', async () => {
    const { fetchImpl } = stub({ redirect: '/moved', redirectStatus: 308 })

    const taken = await withRedirect(async (get) => {
      await httpHostCalls({ ...base, fetch: fetchImpl })('X.y').catch(() => {})

      return get()
    })

    expect(taken?.status).toBe(308)
  })

  test('no session becomes an authentication error', async () => {
    const { fetchImpl } = stub({ unauthenticated: true, error: 'Unauthenticated.' }, 401)

    await expect(httpHostCalls({ ...base, fetch: fetchImpl })('Me.orders')).rejects.toThrow(/Unauthenticated/)
  })

  test('a refused permission becomes an authorization error', async () => {
    const { fetchImpl } = stub({ unauthorized: true, error: 'This action is unauthorized.' }, 403)

    await expect(httpHostCalls({ ...base, fetch: fetchImpl })('Orders.destroy')).rejects.toThrow(/unauthorized/)
  })

  test('a result of null stays null rather than becoming undefined', async () => {
    const { fetchImpl } = stub({ result: null })
    expect(await httpHostCalls({ ...base, fetch: fetchImpl })('X.y')).toBeNull()
  })

  test("a cookie the backend sets - a login - lands on the page's response, each its own header", async () => {
    const fetchImpl = (async () => {
      const headers = new Headers({ 'content-type': 'application/json' })

      headers.append('Set-Cookie', 'session=abc; Path=/; HttpOnly')
      headers.append('Set-Cookie', 'remember=1; Path=/')

      return new Response(JSON.stringify({ redirect: '/dashboard' }), { headers })
    }) as unknown as typeof fetch
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const cookies = await withRequest(new Request('https://app.test/login'), () =>
      withResponseDraft(async ({ taken }) => {
        // A login that redirects: the redirect is thrown, the cookie still set.
        await withRedirect(async () => {
          await call('Auth.login').catch(() => {})
        })

        return taken().getSetCookie()
      }),
    )

    expect(cookies).toEqual(['session=abc; Path=/; HttpOnly', 'remember=1; Path=/'])
  })

  // A link the visitor only scrolled past is not a page they opened: the
  // backend is told, and a cookie it sets anyway never reaches the browser.
  test('a prefetch says so on every call, and keeps the cookies it is sent', async () => {
    const seen: Record<string, string>[] = []
    const fetchImpl = (async (_url: unknown, init: any) => {
      seen.push(Object.fromEntries(Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), String(v)])))
      const headers = new Headers({ 'content-type': 'application/json' })

      headers.append('Set-Cookie', 'session=abc; Path=/; HttpOnly')

      return new Response(JSON.stringify({ result: 'ok' }), { headers })
    }) as unknown as typeof fetch
    const call = httpHostCalls({ ...base, fetch: fetchImpl })
    const visit = (headers: Record<string, string>) =>
      withRequest(new Request('https://app.test/settings', { headers }), () =>
        withResponseDraft(async ({ taken }) => {
          await call('Shared.user')

          return taken().getSetCookie()
        }),
      )

    expect(await visit({ 'X-RSC': '1', 'X-RSC-Prefetch': '1' })).toEqual([])
    expect(seen[0]['x-rsc-prefetch']).toBe('1')
    expect(seen[0]['x-rsc-render']).toMatch(/^[0-9a-f-]{36}$/)

    expect(await visit({ 'X-RSC': '1' })).toEqual(['session=abc; Path=/; HttpOnly'])
    expect(seen[1]['x-rsc-prefetch']).toBeUndefined()
  })

  // The header is the visitor's to send. On a post it told the backend to put
  // their session back as it was - after the action had run and counted an
  // attempt there - and dropped the cookie that signed them in.
  test('a post is never a prefetch, whatever its headers say', async () => {
    const seen: Record<string, string>[] = []
    const fetchImpl = (async (_url: unknown, init: any) => {
      seen.push(Object.fromEntries(Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), String(v)])))
      const headers = new Headers({ 'content-type': 'application/json' })

      headers.append('Set-Cookie', 'session=abc; Path=/; HttpOnly')

      return new Response(JSON.stringify({ result: 'ok' }), { headers })
    }) as unknown as typeof fetch
    const call = httpHostCalls({ ...base, fetch: fetchImpl })
    const cookies = await withRequest(
      new Request('https://app.test/_rsc/action', { method: 'POST', headers: { 'X-RSC-Prefetch': '1' }, body: '[]' }),
      () =>
        withResponseDraft(async ({ taken }) => {
          await call('Auth.attempt')

          return taken().getSetCookie()
        }),
    )

    expect(seen[0]['x-rsc-prefetch']).toBeUndefined()
    expect(cookies).toEqual(['session=abc; Path=/; HttpOnly'])
  })

  test('a cookie set after the response went out is said, not silently dropped', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ result: 1 }), {
        headers: { 'content-type': 'application/json', 'set-cookie': 'late=1' },
      })) as unknown as typeof fetch
    const call = httpHostCalls({ ...base, fetch: fetchImpl })
    const warnings: string[] = []
    const warn = console.warn

    console.warn = (m: string) => void warnings.push(m)

    try {
      await withRequest(new Request('https://app.test/'), () =>
        withResponseDraft(async ({ seal, taken }) => {
          seal()
          expect(await call('Reads.something')).toBe(1)
          expect(taken().getSetCookie()).toEqual([])
        }),
      )
    } finally {
      console.warn = warn
    }

    expect(warnings.some((w) => w.includes('cannot reach the browser'))).toBe(true)
  })
})

// Calls issued in the same tick of a render - sibling components each
// awaiting rpc() - travel as one POST, so a page's parallel reads cost the
// host one request rather than one each. Everything below the wire stays
// per call: a refusal reaches the caller that was refused, a revalidation
// lands in the render that asked, and a host that has never seen the envelope
// gets single calls from then on.
// A url nothing here owns is forwarded to the backend, and a path beginning
// //other.host used to be forwarded to other.host instead - with the visitor's
// cookies and the backend's credentials on it.
describe('backendTarget', () => {
  const to = (path: string, backend = 'http://127.0.0.1:8000') =>
    backendTarget(backend, new URL('http://app.test' + path))?.href

  test('the same path and query, on the backend', () => {
    expect(to('/auth/callback?code=1&state=a%2Fb')).toBe('http://127.0.0.1:8000/auth/callback?code=1&state=a%2Fb')
    expect(to('/')).toBe('http://127.0.0.1:8000/')
  })

  test('a portless backend keeps no port of ours, and a trailing slash or path on it adds nothing', () => {
    expect(to('/x', 'http://shop.test')).toBe('http://shop.test/x')
    expect(to('/x', 'https://shop.test/')).toBe('https://shop.test/x')
    expect(to('/x', 'https://shop.test/ignored')).toBe('https://shop.test/x')
  })

  test('a path that names another host stays a path on the backend', () => {
    for (const path of [
      '//evil.test/a?q=1',
      '/\\evil.test/a',
      '///evil.test',
      '//evil.test:4311',
      '/%2f/evil.test',
      '//user:pass@evil.test/',
    ]) {
      expect(new URL(to(path)!).origin).toBe('http://127.0.0.1:8000')
    }

    expect(to('//evil.test/a?q=1')).toBe('http://127.0.0.1:8000//evil.test/a?q=1')
  })
})

describe('batching', () => {
  /**
   * A host that understands the envelope: each call is answered by `answer`,
   * with its own status inside the reply.
   */
  function batchingHost(answer: (name: string, args: unknown[]) => { status?: number } & Record<string, unknown>) {
    const seen: Captured[] = []
    const fetchImpl = (async (url: any, init: any) => {
      const headers: Record<string, string> = {}
      for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = String(v)
      const body = JSON.parse(String(init.body))
      seen.push({ url: String(url), init, headers, body })

      if (Array.isArray(body.calls)) {
        const replies = body.calls.map((c: any) => answer(c.function, c.args))

        return Response.json({ replies })
      }

      const { status = 200, ...reply } = answer(body.function, body.args)

      return Response.json(reply, { status })
    }) as unknown as typeof fetch

    return { seen, fetchImpl }
  }

  test('calls issued in the same tick travel as one POST, and each gets its own answer', async () => {
    const { seen, fetchImpl } = batchingHost((name, args) => ({ result: `${name}(${args.join(',')})` }))
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const [a, b, c] = await Promise.all([call('Orders.recent', 5), call('Me.profile'), call('Cart.count', 'x')])

    expect(seen).toHaveLength(1)
    expect(seen[0].body).toEqual({
      calls: [
        { function: 'Orders.recent', args: [5] },
        { function: 'Me.profile', args: [] },
        { function: 'Cart.count', args: ['x'] },
      ],
    })
    expect([a, b, c]).toEqual(['Orders.recent(5)', 'Me.profile()', 'Cart.count(x)'])
  })

  test('a call on its own goes as itself - nothing new on the wire', async () => {
    const { seen, fetchImpl } = batchingHost(() => ({ result: 1 }))

    await httpHostCalls({ ...base, fetch: fetchImpl })('X.y', 1)

    expect(seen[0].body).toEqual({ function: 'X.y', args: [1] })
  })

  test('two visitors in flight at once never share a request', async () => {
    const { seen, fetchImpl } = batchingHost((name) => ({ result: name }))
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const asVisitor = (cookie: string, ...names: string[]) =>
      withRequest(new Request('http://app.test/', { headers: { cookie } }), async () =>
        Promise.all(names.map((name) => call(name))),
      )

    await Promise.all([asVisitor('session=ada', 'A.one', 'A.two'), asVisitor('session=bob', 'B.one')])

    // Ada's two calls batched, Bob's alone - keyed on what is forwarded.
    expect(seen).toHaveLength(2)
    const ada = seen.find((s) => s.headers.cookie === 'session=ada')!
    const bob = seen.find((s) => s.headers.cookie === 'session=bob')!
    expect(ada.body.calls.map((c: any) => c.function)).toEqual(['A.one', 'A.two'])
    expect(bob.body).toEqual({ function: 'B.one', args: [] })
  })

  // Each render is a request of its own to the backend - the session's flash
  // is kept for one render's calls - so two of one visitor's never mix.
  test("one visitor's two renders in flight at once never share a request", async () => {
    const { seen, fetchImpl } = batchingHost((name) => ({ result: name }))
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const render = (name: string) =>
      withRequest(new Request('http://app.test/', { headers: { cookie: 'session=ada' } }), async () => call(name))

    await Promise.all([render('A.one'), render('A.two')])

    expect(seen).toHaveLength(2)
    expect(seen[0].headers['x-rsc-render']).not.toBe(seen[1].headers['x-rsc-render'])
  })

  // An action carries the page it was posted from and no render id, so two
  // guests with no cookie posting the same form at once sent the same
  // headers - and their sign-ups shared a batch, which cannot set a cookie:
  // both were registered, and neither was signed in.
  test('an action is never batched, even with another identical to it', async () => {
    const { postedFrom } = await import('../../src/request')
    const { fetchImpl } = batchingHost((name) => ({ result: name }))
    const seen: unknown[] = []
    const call = httpHostCalls({
      ...base,
      fetch: (async (url: any, init: any) => {
        const response = await fetchImpl(url, init)
        const body = JSON.parse(String(init.body))
        const headers = new Headers(response.headers)

        headers.append('Set-Cookie', `session=${body.function ?? 'batch'}`)
        seen.push(body)

        return new Response(await response.text(), { status: response.status, headers })
      }) as unknown as typeof fetch,
    })

    const signUp = () =>
      withRequest(new Request('http://app.test/_rsc/action', { method: 'POST' }), () =>
        withResponseDraft(async ({ taken }) => {
          postedFrom({ url: 'http://app.test/register', params: {} })
          await call('Registration.store')
          postedFrom(null)

          return taken().getSetCookie()
        }),
      )

    const [ada, bob] = await Promise.all([signUp(), signUp()])

    expect(seen).toEqual([
      { function: 'Registration.store', args: [] },
      { function: 'Registration.store', args: [] },
    ])
    expect(ada).toEqual(['session=Registration.store'])
    expect(bob).toEqual(['session=Registration.store'])
  })

  test('a refusal inside a batch reaches the caller that was refused, and no one else', async () => {
    const { fetchImpl } = batchingHost((name) =>
      name === 'Orders.create' ? { status: 422, validationErrors: { name: ['Already taken.'] } } : { result: 'fine' },
    )
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const [ok, refused] = await Promise.allSettled([call('Me.profile'), call('Orders.create')])

    expect(ok).toEqual({ status: 'fulfilled', value: 'fine' })
    expect(refused.status).toBe('rejected')
    expect(isActionValidationError((refused as PromiseRejectedResult).reason)).toBe(true)
  })

  test('a redirect and a revalidation land in the render that asked, not in the timer that answered', async () => {
    const { fetchImpl } = batchingHost((name) =>
      name === 'Guard.check' ? { redirect: '/login' } : { result: 'ok', revalidate: ['orders'] },
    )
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const [guard, action] = await Promise.all([
      withRedirect(async (taken) => {
        await call('Guard.check').catch(() => {})

        return taken()
      }),
      withRevalidation(async (take) => {
        await call('Orders.create')

        return take()
      }),
    ])

    expect(guard?.location).toBe('/login')
    expect(action).toEqual(['orders'])
  })

  test('a host that does not take batches fails every call in one, saying so - never re-sent one by one', async () => {
    // A host written to the single shape: `calls` is a call with no function.
    const { seen, fetchImpl } = stub({ error: 'A host call needs a "function" name.' }, 400)
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const results = await Promise.allSettled([call('A.one'), call('B.one')])

    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])

    const reason = String((results[0] as PromiseRejectedResult).reason)

    expect(reason).toContain('was not answered as a batch (400: A host call needs a "function" name.)')
    expect(reason).toContain('your-own-backend/calls#batches')
    // One request: no fallback, no second try, no calls run twice.
    expect(seen).toHaveLength(1)
  })

  test('a batch refused whole - the wrong secret - fails every call with what the host said', async () => {
    const { fetchImpl } = stub({ error: 'Bad host-call secret.' }, 403)
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const results = await Promise.allSettled([call('A.one'), call('B.one')])

    expect(results.every((r) => r.status === 'rejected' && String(r.reason).includes('Bad host-call secret.'))).toBe(
      true,
    )
  })

  test('a batch that cannot reach the host fails every call, and is not re-sent one by one', async () => {
    let attempts = 0
    const fetchImpl = (async () => {
      attempts++
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const results = await Promise.allSettled([call('A.one'), call('B.one')])

    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(String((results[0] as PromiseRejectedResult).reason)).toContain('could not reach the host')
    // An action may have run on a host that then went away; sending it again
    // is worse than reporting it failed.
    expect(attempts).toBe(1)
  })
})

describe('a batch answered as it goes', () => {
  /**
   * A host that streams the batch: one line per call, each written when that
   * call's answer is ready - which for a slow call is later than for a fast
   * one beside it.
   */
  function streamingHost(delays: Record<string, number>, answer: (name: string) => Record<string, unknown>) {
    const seen: Captured[] = []
    const fetchImpl = (async (url: any, init: any) => {
      const body = JSON.parse(String(init.body))
      seen.push({ url: String(url), init, headers: {}, body })

      if (!Array.isArray(body.calls)) {
        return Response.json(answer(body.function))
      }

      const encoder = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          let open = body.calls.length

          body.calls.forEach((c: any, index: number) => {
            setTimeout(() => {
              controller.enqueue(encoder.encode(JSON.stringify({ index, ...answer(c.function) }) + '\n'))
              if (--open === 0) controller.close()
            }, delays[c.function] ?? 0)
          })
        },
      })

      return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } })
    }) as unknown as typeof fetch

    return { seen, fetchImpl }
  }

  test('a fast call resolves while a slow sibling is still running', async () => {
    // The batch saved the round trips; a page's boundaries still stream
    // independently, because the fast read is not held behind the slow one.
    const { seen, fetchImpl } = streamingHost({ 'Orders.slow': 120, 'Me.fast': 0 }, (name) => ({ result: name }))
    const call = httpHostCalls({ ...base, fetch: fetchImpl })
    const settled: string[] = []

    const slow = call('Orders.slow').then((r) => (settled.push('slow'), r))
    const fast = call('Me.fast').then((r) => (settled.push('fast'), r))

    expect(await fast).toBe('Me.fast')
    expect(settled).toEqual(['fast'])
    expect(await slow).toBe('Orders.slow')
    expect(settled).toEqual(['fast', 'slow'])
    expect(seen).toHaveLength(1)
  })

  test('a refusal on one line reaches its caller alone, whatever order the lines came in', async () => {
    const { fetchImpl } = streamingHost({ 'A.ok': 30, 'B.refused': 0 }, (name) =>
      name === 'B.refused' ? { status: 422, validationErrors: { name: ['taken'] } } : { result: 'fine' },
    )
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const [a, b] = await Promise.allSettled([call('A.ok'), call('B.refused')])

    expect(a).toMatchObject({ status: 'fulfilled', value: 'fine' })
    expect(b.status).toBe('rejected')
  })

  test('a call the host never answered is rejected when the batch closes, not left pending', async () => {
    const fetchImpl = (async () =>
      new Response('{"index":0,"result":1}\n', {
        headers: { 'content-type': 'application/x-ndjson' },
      })) as unknown as typeof fetch
    const call = httpHostCalls({ ...base, fetch: fetchImpl })

    const [a, b] = await Promise.allSettled([call('A.one'), call('B.one')])

    expect(a).toMatchObject({ status: 'fulfilled', value: 1 })
    expect(b.status).toBe('rejected')
    expect(String((b as PromiseRejectedResult).reason)).toContain('"B.one" was not answered')
  })
})

// Two processes in one container: the renderer is often up before the backend,
// and the first page's calls meet a port that refuses. Nothing reached the
// backend, so trying again cannot run a call twice.
describe('a backend still starting', () => {
  const refusing = (
    times: number,
    error: unknown = Object.assign(new TypeError('Unable to connect'), { code: 'ECONNREFUSED' }),
  ) => {
    let tries = 0

    const fetchImpl = (async () => {
      tries++
      if (tries <= times) throw error

      return new Response(JSON.stringify({ result: 'up' }), { headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch

    return { fetchImpl, tries: () => tries }
  }

  test('a refused connection is tried again until the backend answers', async () => {
    const { fetchImpl, tries } = refusing(3)

    expect(await httpHostCalls({ ...base, fetch: fetchImpl })('X.y')).toBe('up')
    expect(tries()).toBe(4)
  })

  test("Node's refusal, which is on the error's cause, is one too", async () => {
    const node = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
    })
    const { fetchImpl, tries } = refusing(1, node)

    expect(await httpHostCalls({ ...base, fetch: fetchImpl })('X.y')).toBe('up')
    expect(tries()).toBe(2)
  })

  test('only for refusedRetryMs, then the call fails naming the host', async () => {
    const { fetchImpl, tries } = refusing(Infinity)
    const started = Date.now()

    await expect(httpHostCalls({ ...base, fetch: fetchImpl, refusedRetryMs: 300 })('X.y')).rejects.toThrow(
      'could not reach the host',
    )
    // It stopped near the window, not at the 30s timeout; loose, since a
    // loaded run delays every timer.
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(tries()).toBeGreaterThan(1)
  })

  test('anything but a refusal is never sent again: the call may have run', async () => {
    const reset = Object.assign(new TypeError('socket hang up'), { code: 'ECONNRESET' })
    const { fetchImpl, tries } = refusing(1, reset)

    await expect(httpHostCalls({ ...base, fetch: fetchImpl })('Orders.place')).rejects.toThrow(
      'could not reach the host',
    )
    expect(tries()).toBe(1)
  })

  test('0 turns it off', async () => {
    const { fetchImpl, tries } = refusing(1)

    await expect(httpHostCalls({ ...base, fetch: fetchImpl, refusedRetryMs: 0 })('X.y')).rejects.toThrow(
      'could not reach the host',
    )
    expect(tries()).toBe(1)
  })

  test("with this runtime's own fetch, against a port that opens a moment later", async () => {
    const port = 46000 + Math.floor(Math.random() * 1000)
    let server: { stop(force?: boolean): void } | undefined

    setTimeout(() => {
      server = Bun.serve({ port, fetch: () => Response.json({ result: 'late' }) })
    }, 200)

    try {
      expect(await httpHostCalls({ ...base, endpoint: `http://127.0.0.1:${port}/__rsc/host-call` })('X.y')).toBe('late')
    } finally {
      server?.stop(true)
    }
  })
})

// RSC_BACKEND_HEADERS: a platform in front of the backend - a private
// preview's edge - lets the renderer through on a fixed header.
describe('fixed backend headers', () => {
  test("ride on every call, beside the protocol's own", async () => {
    const { seen, fetchImpl } = stub({ result: 'ok' })

    await httpHostCalls({ ...base, fetch: fetchImpl, headers: { 'X-Preview-Token': 'tok' } })('X.y')

    expect(seen[0].headers['x-preview-token']).toBe('tok')
    expect(seen[0].headers['x-rsc-host-secret']).toBe('s3cret')
  })

  test("ride on a render as nobody too: they are the deployment's, not the visitor's", async () => {
    const { renderAsNobody } = await import('../../src/request')
    const { seen, fetchImpl } = stub({ result: 'ok' })
    const call = httpHostCalls({ ...base, fetch: fetchImpl, headers: { 'X-Preview-Token': 'tok' } })

    await withRequest(
      new Request('https://app.test/', { headers: { cookie: 'a=1', 'user-agent': 'Mozilla/5.0 (Visitor)' } }),
      () => {
        renderAsNobody()

        return call('X.y')
      },
    )

    expect(seen[0].headers['x-preview-token']).toBe('tok')
    expect(seen[0].headers.cookie).toBeUndefined()
  })

  test('are read from a JSON object, names lowercased, none when unset', () => {
    expect(backendHeaders('{"X-Preview-Token":"abc"}')).toEqual({ 'x-preview-token': 'abc' })
    expect(backendHeaders(undefined)).toEqual({})
    expect(backendHeaders('')).toEqual({})
  })

  test('malformed is an error naming the variable and never the value', () => {
    for (const bad of ['X-Token: abc', '["abc"]', '{"X-Token":1}', '{"bad name":"abc"}', '{"X-Token":"a\\r\\nb"}']) {
      const error = (() => {
        try {
          backendHeaders(bad)
        } catch (e) {
          return e as Error
        }
      })()

      expect(error?.message, bad).toStartWith('RSC_BACKEND_HEADERS must be a JSON object')
      expect(error?.message, bad).not.toContain('abc')
    }
  })

  test("may not take a name rsc-kit sets, or the visitor's", () => {
    for (const name of ['Cookie', 'Authorization', 'X-RSC-Host-Secret', 'Content-Type', 'Host']) {
      expect(() => backendHeaders(JSON.stringify({ [name]: 'v' })), name).toThrow('set by rsc-kit itself')
    }
  })
})

// Decided in four places once, which disagreed.
describe('the backend an environment names', () => {
  test('needs an address and a secret, and says where host calls go', async () => {
    const { backendFromEnv } = await import('../../src/hostCalls')

    expect(backendFromEnv({ APP_URL: 'http://app.test/', RSC_HOST_CALL_SECRET: 's' })).toEqual({
      origin: 'http://app.test',
      secret: 's',
      path: '/__rsc/host-call',
      endpoint: 'http://app.test/__rsc/host-call',
    })
    expect(backendFromEnv({ APP_URL: 'http://app.test' })).toBeNull()
    expect(backendFromEnv({ RSC_HOST_CALL_SECRET: 's' })).toBeNull()
  })

  test('an empty RSC_BACKEND is an unset one', async () => {
    // `RSC_BACKEND=` in a .env: urls were forwarded to APP_URL while host
    // calls, reading it with ??, found an empty address and were never installed.
    const { backendFromEnv } = await import('../../src/hostCalls')

    expect(backendFromEnv({ RSC_BACKEND: '', APP_URL: 'http://app.test', RSC_HOST_CALL_SECRET: 's' })?.origin).toBe(
      'http://app.test',
    )
    expect(
      backendFromEnv({ RSC_BACKEND: 'http://api.test', APP_URL: 'http://app.test', RSC_HOST_CALL_SECRET: 's' })?.origin,
    ).toBe('http://api.test')
  })

  test('what the config wrote down wins, the path included', async () => {
    const { backendFromEnv, hostCallPath } = await import('../../src/hostCalls')
    const env = { APP_URL: 'http://app.test', RSC_HOST_CALL_SECRET: 's', RSC_HOST_CALL_PATH: '/env-path' }

    expect(backendFromEnv(env)?.endpoint).toBe('http://app.test/env-path')
    expect(backendFromEnv(env, { path: '/rpc', endpoint: 'http://other.test', secret: 't' })).toEqual({
      origin: 'http://other.test',
      secret: 't',
      path: '/rpc',
      endpoint: 'http://other.test/rpc',
    })
    // The built server passes only the path, and '' when the config named none.
    expect(hostCallPath(env, '')).toBe('/env-path')
    expect(hostCallPath({}, '')).toBe('/__rsc/host-call')
  })
})
