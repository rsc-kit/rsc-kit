// gzip for what the host answers, where nothing in front of it will.
//
// The rules: only for a request that accepts it, only for text-shaped
// answers big enough to matter, never over something already encoded or
// marked no-transform, never a HEAD or a 204. A stream stays a stream: every
// chunk is flushed through, so a shell reaches the browser before the holes
// have filled. A stored answer is compressed once and kept.

import { describe, expect, test } from 'bun:test'
import { constants, gunzipSync } from 'node:zlib'
import { compressed, compressedHeld, forgetCompressed, shouldCompress } from '../../src/compress'
import { createRscHandler } from '../../src/host'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('compress.test.ts')

const accepting = (url = 'https://x.test/', init: RequestInit = {}) =>
  new Request(url, {
    ...init,
    headers: { 'accept-encoding': 'gzip, deflate, br', ...(init.headers as Record<string, string>) },
  })

const html = (size = 4096, headers: Record<string, string> = {}) =>
  new Response('<p>' + 'x'.repeat(size) + '</p>', { headers: { 'content-type': 'text/html', ...headers } })

describe('what is compressed', () => {
  test('a text answer, for a request that accepts gzip', () => {
    expect(shouldCompress(accepting(), html())).toBe(true)
    expect(shouldCompress(new Request('https://x.test/'), html())).toBe(false)
    expect(shouldCompress(accepting(), new Response('x', { headers: { 'content-type': 'text/x-component' } }))).toBe(
      true,
    )
  })

  test('not an image, a HEAD, a 204, an already-encoded answer, or a no-transform one', () => {
    expect(shouldCompress(accepting(), new Response('x', { headers: { 'content-type': 'image/png' } }))).toBe(false)
    expect(shouldCompress(accepting('https://x.test/', { method: 'HEAD' }), html())).toBe(false)
    expect(shouldCompress(accepting(), new Response(null, { status: 204 }))).toBe(false)
    expect(shouldCompress(accepting(), html(4096, { 'content-encoding': 'br' }))).toBe(false)
    expect(shouldCompress(accepting(), html(4096, { 'cache-control': 'no-transform' }))).toBe(false)
  })

  test('not something too small to be worth a frame', () => {
    expect(shouldCompress(accepting(), html(10, { 'content-length': '17' }))).toBe(false)
  })
})

describe('the compressed answer', () => {
  test('carries the encoding, drops the length, varies on Accept-Encoding, and decodes to the original', async () => {
    const body = '<p>' + 'hello '.repeat(1000) + '</p>'
    const answer = await compressed(
      accepting(),
      new Response(body, {
        headers: { 'content-type': 'text/html', 'content-length': String(body.length), vary: 'X-RSC' },
      }),
    )

    expect(answer.headers.get('content-encoding')).toBe('gzip')
    expect(answer.headers.get('content-length')).toBeNull()
    expect(answer.headers.get('vary')).toBe('X-RSC, Accept-Encoding')

    const bytes = new Uint8Array(await answer.arrayBuffer())

    expect(bytes.length).toBeLessThan(body.length / 10)
    expect(gunzipSync(bytes).toString()).toBe(body)
  })

  test('a stream is flushed chunk by chunk: the shell arrives before the rest is written', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const encoder = new TextEncoder()
    const shell = '<html><body>' + 'shell '.repeat(500)
    const rest = 'late '.repeat(500) + '</body></html>'
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(shell))
        await gate
        controller.enqueue(encoder.encode(rest))
        controller.close()
      },
    })
    const answer = await compressed(accepting(), new Response(body, { headers: { 'content-type': 'text/html' } }))
    const reader = answer.body!.getReader()

    // Before the gate opens, compressed bytes for the shell are already out.
    const chunks: Uint8Array[] = []
    const first = await Promise.race([
      reader.read().then((r) => {
        if (r.value) chunks.push(r.value)

        return r.value?.length ?? 0
      }),
      new Promise<number>((resolve) => setTimeout(() => resolve(-1), 500)),
    ])

    expect(first).toBeGreaterThan(0)

    release()

    for (;;) {
      const { done, value } = await reader.read()

      if (done) break

      chunks.push(value)
    }

    // Reassembled, it is the whole page.
    expect(gunzipSync(Buffer.concat(chunks.map((c) => Buffer.from(c)))).toString()).toBe(shell + rest)
  })

  test('a shell under a kilobyte is not held for the data that follows it', async () => {
    // A client navigation that skips every layout sends the page alone: a
    // small shell, then the slow part. The peek for a kilobyte waited for the
    // end of the stream to learn the answer was small, so the shell - and the
    // loading state in it - reached the browser with the data, or not at all.
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const encoder = new TextEncoder()
    const shell = '0:["$","p",null,{"id":"tab-loading","children":"loading"}]\n' + '1:"pad"\n'.repeat(20)
    const rest = '2:"the data"\n'
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(shell))
        await gate
        controller.enqueue(encoder.encode(rest))
        controller.close()
      },
    })

    expect(shell.length).toBeLessThan(1024)

    const answer = await compressed(
      accepting(),
      new Response(body, { headers: { 'content-type': 'text/x-component' } }),
    )
    const reader = answer.body!.getReader()
    const chunks: Uint8Array[] = []
    const first = await Promise.race([
      reader.read().then((r) => {
        if (r.value) chunks.push(r.value)

        return r.value?.length ?? 0
      }),
      new Promise<number>((resolve) => setTimeout(() => resolve(-1), 500)),
    ])

    // Out before the gate opens: the shell, not the shell with its tail.
    expect(first).toBeGreaterThan(0)
    expect(answer.headers.get('content-encoding')).toBe('gzip')

    release()

    for (;;) {
      const { done, value } = await reader.read()

      if (done) break

      chunks.push(value)
    }

    expect(gunzipSync(Buffer.concat(chunks.map((c) => Buffer.from(c)))).toString()).toBe(shell + rest)
  })

  test('every chunk arrives once, in order, whichever side of the peek it landed on', async () => {
    // The read that is still waiting when the peek gives up is the next
    // chunk's; reading again would skip it.
    const encoder = new TextEncoder()
    const parts = ['first ', 'second ', 'third ', 'fourth ', 'fifth']
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const [i, part] of parts.entries()) {
          // 0, 20, 0, 20, 0: some inside the peek, some after it.
          if (i % 2 === 1) await new Promise((resolve) => setTimeout(resolve, 20))

          controller.enqueue(encoder.encode(part))
        }

        controller.close()
      },
    })
    const answer = await compressed(accepting(), new Response(body, { headers: { 'content-type': 'text/html' } }))

    expect(answer.headers.get('content-encoding')).toBe('gzip')
    expect(gunzipSync(Buffer.from(await answer.arrayBuffer())).toString()).toBe(parts.join(''))
  })

  test('a small answer in several chunks that ends at once is still sent as it was', async () => {
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('ok '))
        controller.enqueue(encoder.encode('then done'))
        controller.close()
      },
    })
    const answer = await compressed(accepting(), new Response(body, { headers: { 'content-type': 'text/plain' } }))

    expect(answer.headers.get('content-encoding')).toBeNull()
    expect(await answer.text()).toBe('ok then done')
  })

  test('a finished answer is compressed at once, not through a stream', async () => {
    const rows = Array.from({ length: 200 }, (_, id) => ({ id, status: 'paid' }))
    const answer = await compressed(accepting(), Response.json(rows, { status: 201 }))

    expect(Bun.inspect(answer)).not.toContain('ReadableStream')
    expect(answer.status).toBe(201)
    expect(answer.headers.get('content-encoding')).toBe('gzip')
    expect(JSON.parse(gunzipSync(Buffer.from(await answer.arrayBuffer())).toString())).toEqual(rows)
  })

  test('the first chunk is waited for, however long it takes', async () => {
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        await new Promise((resolve) => setTimeout(resolve, 60))
        controller.enqueue(encoder.encode('late but whole'))
        controller.close()
      },
    })
    const answer = await compressed(accepting(), new Response(body, { headers: { 'content-type': 'text/plain' } }))

    expect(await answer.text()).toBe('late but whole')
  })

  test('a stored answer is compressed once and reused', async () => {
    forgetCompressed()

    const body = 'stored '.repeat(1000)
    const first = await compressed(
      accepting(),
      new Response(body, { headers: { 'content-type': 'text/html' } }),
      'v1\n/',
    )
    const second = await compressed(
      accepting(),
      new Response('DIFFERENT ' + body, { headers: { 'content-type': 'text/html' } }),
      'v1\n/',
    )

    // The second answer for the same key is the first's bytes: stored means
    // the same bytes for everyone, and the key carries the build.
    expect(await second.text()).toBe(await first.text())
    expect(
      gunzipSync(
        new Uint8Array(
          await (
            await compressed(accepting(), new Response(body, { headers: { 'content-type': 'text/html' } }), 'v1\n/')
          ).arrayBuffer(),
        ),
      ).toString(),
    ).toBe(body)
  })
})

describe('what is compressed once', () => {
  test('is reused without reading the answer again, so a held one never builds its body', async () => {
    forgetCompressed()

    const body = 'held '.repeat(1000)

    await compressed(accepting(), new Response(body, { headers: { 'content-type': 'text/html' } }), 'v1\nheld')

    // On Node a Response is srvx's, and reading its body is what builds the
    // real one: a stored page's bytes are in hand, so nothing asks.
    const untouchable = {
      status: 200,
      statusText: '',
      headers: new Headers({ 'content-type': 'text/html' }),
      get body(): never {
        throw new Error('the body was read')
      },
      arrayBuffer(): never {
        throw new Error('the body was read')
      },
    } as unknown as Response
    const answer = await compressed(accepting(), untouchable, 'v1\nheld')

    expect(answer.headers.get('content-encoding')).toBe('gzip')
    expect(gunzipSync(new Uint8Array(await answer.arrayBuffer())).toString()).toBe(body)
  })

  test('is still not compressed for a HEAD, a 304 or a request that does not accept it', async () => {
    forgetCompressed()

    const body = 'held '.repeat(1000)
    const make = (status = 200) =>
      new Response(status === 304 ? null : body, { status, headers: { 'content-type': 'text/html' } })

    await compressed(accepting(), make(), 'k')

    expect(
      (await compressed(accepting('https://x.test/', { method: 'HEAD' }), make(), 'k')).headers.get('content-encoding'),
    ).toBeNull()
    expect((await compressed(accepting(), make(304), 'k')).headers.get('content-encoding')).toBeNull()
    expect((await compressed(new Request('https://x.test/'), make(), 'k')).headers.get('content-encoding')).toBeNull()
  })

  test('is held by its size, least recently used first, and never cleared wholesale', async () => {
    forgetCompressed()

    // Random bytes, so each compresses to about its own size: 4 MB apiece.
    const big = () =>
      new Response(
        Buffer.from(crypto.getRandomValues(new Uint8Array(65536)))
          .toString('base64')
          .repeat(48),
        { headers: { 'content-type': 'text/plain' } },
      )

    for (let i = 0; i < 6; i++) await compressed(accepting(), big(), `big-${i}`)

    const six = compressedHeld()

    expect(six.entries).toBe(6)

    // Asked for again, the first is the most recently used.
    await compressed(accepting(), big(), 'big-0')

    for (let i = 6; i < 14; i++) await compressed(accepting(), big(), `big-${i}`)

    const after = compressedHeld()

    expect(after.bytes).toBeLessThanOrEqual(32 * 1024 * 1024)
    expect(after.entries).toBeGreaterThan(1)

    // big-0 survived the ones written before it was asked for again: a
    // second request for it reuses the bytes, so the count does not move.
    const before = compressedHeld().entries
    const untouchable = {
      status: 200,
      headers: new Headers({ 'content-type': 'text/plain' }),
      get body(): never {
        throw new Error('evicted')
      },
    } as unknown as Response

    await compressed(accepting(), untouchable, 'big-13')
    expect(compressedHeld().entries).toBe(before)
    await expect(compressed(accepting(), untouchable, 'big-1')).rejects.toThrow('evicted')
  })

  test('takes a thousand small answers and more without starting again', async () => {
    forgetCompressed()

    const page = 'small page '.repeat(200)

    for (let i = 0; i < 1500; i++)
      await compressed(accepting(), new Response(page, { headers: { 'content-type': 'text/html' } }), `page-${i}`)

    expect(compressedHeld().entries).toBe(1500)
  })
})

describe('through the host', () => {
  const manifest = {
    version: 'b1',
    routes: [],
    intercepts: [],
    apis: [
      {
        name: 'app/api/big/route',
        segments: [
          { type: 'static', value: 'api' },
          { type: 'static', value: 'big' },
        ],
        methods: ['GET'],
        middleware: [],
      },
    ],
  }
  const engine = {
    manifest: () => manifest,
    async handleApiRoute() {
      return Response.json({ rows: Array.from({ length: 500 }, (_, i) => ({ i, name: 'row ' + i })) })
    },
  }

  test('an api route answers gzipped to a request that accepts it, raw otherwise', async () => {
    const handle = createRscHandler({ engine: engine as never })
    const zipped = await handle(accepting('https://x.test/api/big'))
    const raw = await handle(new Request('https://x.test/api/big'))

    expect(zipped!.headers.get('content-encoding')).toBe('gzip')
    expect(zipped!.headers.get('x-rsc-kit')).toBe('rendered')
    expect(JSON.parse(gunzipSync(new Uint8Array(await zipped!.arrayBuffer())).toString()).rows).toHaveLength(500)
    expect(raw!.headers.get('content-encoding')).toBeNull()
  })

  test('a small answer with no Content-Length goes out as it was', async () => {
    // Response.json() carries no length for the rule to read; the body is
    // peeked instead. /api/health was 15 bytes and came back gzipped.
    const small = {
      ...engine,
      async handleApiRoute() {
        return Response.json({ ok: true })
      },
    }
    const handle = createRscHandler({ engine: small as never })
    const answer = await handle(accepting('https://x.test/api/big'))

    expect(answer!.headers.get('content-encoding')).toBeNull()
    expect(await answer!.json()).toEqual({ ok: true })
  })

  test('and not when the host is told not to', async () => {
    const handle = createRscHandler({ engine: engine as never, compress: false })
    const answer = await handle(accepting('https://x.test/api/big'))

    expect(answer!.headers.get('content-encoding')).toBeNull()
  })
})

describe('a stored page and its payload', () => {
  test('compressed, do not share bytes: the key carries what the answer varies on', async () => {
    // Keyed by the path alone, the X-RSC payload request for /login found
    // the document's gzip waiting and hydration decoded HTML as Flight -
    // silently, on every stored page in production, where dev was fine.
    forgetCompressed()

    const html = '<html><body>' + 'login form '.repeat(300) + '</body></html>'
    const flight = '0:' + JSON.stringify(['$', 'div', null, { children: 'flight '.repeat(300) }])
    const files: Record<string, string> = {
      'login.html': html,
      'login.meta.json': JSON.stringify({ layouts: ['app/layout'] }),
      'login.flight': flight,
    }
    const manifest = {
      version: 'b7',
      routes: [
        {
          url: '/login',
          component: 'app/login/page',
          segments: [{ type: 'static', value: 'login' }],
          layouts: ['app/layout'],
          middleware: [],
          loadings: [],
          slots: {},
          sections: [],
          staticParams: false,
        },
      ],
      intercepts: [],
      apis: [],
    }
    const engine = { manifest: () => manifest }
    const handle = createRscHandler({
      engine: engine as never,
      version: 'b7',
      prerendered: async (name: string) => files[name] ?? null,
    })

    const document = await handle(accepting('https://x.test/login'))
    const payload = await handle(accepting('https://x.test/login', { headers: { 'X-RSC': '1' } }))

    expect(document!.headers.get('content-encoding')).toBe('gzip')
    expect(payload!.headers.get('content-encoding')).toBe('gzip')
    // As cacheable as the document it boots: the same bytes for everyone.
    // Marked no-store, the service worker refused to keep it and a precached
    // page rendered offline and never hydrated.
    expect(payload!.headers.get('cache-control')).toBe(document!.headers.get('cache-control'))
    expect(payload!.headers.get('cache-control')).not.toContain('no-store')
    expect(gunzipSync(new Uint8Array(await document!.arrayBuffer())).toString()).toBe(html)
    expect(gunzipSync(new Uint8Array(await payload!.arrayBuffer())).toString()).toBe(flight)

    // One entry per file, whatever the request's headers say: a client that
    // names its own X-RSC-Segments is not a new answer to compress.
    const held = compressedHeld().entries

    for (const segments of ['app/layout', 'nonsense', 'x'.repeat(40)]) {
      const again = await handle(
        accepting('https://x.test/login', { headers: { 'X-RSC': '1', 'X-RSC-Segments': segments } }),
      )

      expect(gunzipSync(new Uint8Array(await again!.arrayBuffer())).toString()).toBe(flight)
    }

    expect(compressedHeld().entries).toBe(held)
  })
})

describe('a stream of events', () => {
  // A port found the change stream delivered nothing - not even headers - to
  // any browser, since every browser sends Accept-Encoding: gzip.
  test('is never compressed, whatever the request accepts', async () => {
    const stream = (headers: Record<string, string> = {}) =>
      new Response('data: {}\n\n', { headers: { 'content-type': 'text/event-stream; charset=utf-8', ...headers } })

    expect(shouldCompress(accepting(), stream())).toBe(false)
    expect(shouldCompress(accepting(), stream({ 'cache-control': 'no-store' }))).toBe(false)
  })

  test('events() and the refreshOn stream tell a proxy not to transform them either', async () => {
    const { events } = await import('../../src/events')
    const { changes, configureChanged, sign } = await import('../../src/changed')

    const route = events(async function* () {
      yield { ok: true }
    })
    const fromEvents = route(new Request('https://x.test/api/e'), {
      params: Promise.resolve({}),
      searchParams: Promise.resolve(new URLSearchParams()),
    })

    configureChanged({ secret: 'compress-test' })
    const watching = await changes(
      new Request('https://x.test/_rsc/changes?w=' + encodeURIComponent(JSON.stringify([['a', 0, await sign('a')]]))),
    )

    for (const response of [fromEvents, watching]) {
      expect(response.headers.get('cache-control')).toContain('no-transform')
      expect(shouldCompress(accepting(), response)).toBe(false)
      await response.body?.cancel()
    }
  })
})

describe('a client slower than the answer', () => {
  test('holds the source back, rather than having the whole of it kept in memory', async () => {
    const total = 400
    const sent: Uint8Array[] = []
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent.length === total) return controller.close()

        // Random, so it does not compress away to nothing.
        const chunk = crypto.getRandomValues(new Uint8Array(16 * 1024))

        sent.push(chunk)
        controller.enqueue(chunk)
      },
    })
    const response = await compressed(accepting(), new Response(body, { headers: { 'content-type': 'text/csv' } }))
    const reader = response.body!.getReader()
    const got: Uint8Array[] = [(await reader.read()).value!]

    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(sent.length).toBeLessThan(40)

    // And all of it arrives once the client reads on.
    for (;;) {
      const { done, value } = await reader.read()

      if (done) break
      got.push(value)
    }

    expect(sent.length).toBe(total)
    expect(gunzipSync(Buffer.concat(got)).equals(Buffer.concat(sent))).toBe(true)
  })
})

describe('small chunks of one page', () => {
  const html = { headers: { 'content-type': 'text/html' } }
  const bytes = (text: string) => new TextEncoder().encode(text)
  const shell = bytes('<p>shell</p>'.repeat(200))

  test('ready together, are compressed together', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of [shell, bytes('<script>'), bytes('hole'), bytes('</script>')]) controller.enqueue(chunk)
        controller.close()
      },
    })
    const response = await compressed(accepting(), new Response(body, html))
    const got: Uint8Array[] = []

    for await (const chunk of response.body! as unknown as AsyncIterable<Uint8Array>) got.push(chunk)

    // The page, and the end of the gzip - not a flush for each piece.
    expect(got.length).toBeLessThanOrEqual(2)
    expect(gunzipSync(Buffer.concat(got)).toString()).toBe(Buffer.from(shell).toString() + '<script>hole</script>')
  })

  test('are not held for one still to come', async () => {
    let finish!: () => void
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(shell)
        finish = () => {
          controller.enqueue(bytes('late'))
          controller.close()
        }
      },
    })
    const reader = (await compressed(accepting(), new Response(body, html))).body!.getReader()
    // Nothing more is written until this has arrived, so holding it would hang.
    const first = (await reader.read()).value!

    expect(gunzipSync(first, { finishFlush: constants.Z_SYNC_FLUSH }).toString()).toBe(Buffer.from(shell).toString())
    finish()

    const got = [first]

    for (;;) {
      const { done, value } = await reader.read()

      if (done) break
      got.push(value)
    }

    expect(gunzipSync(Buffer.concat(got)).toString()).toEndWith('</p>late')
  })

  test('a failure after the first of them still reaches the reader', async () => {
    let fail!: () => void
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(shell)
        fail = () => controller.error(new Error('the render died'))
      },
    })
    const reader = (await compressed(accepting(), new Response(body, html))).body!.getReader()

    await reader.read()
    fail()

    await expect(
      (async () => {
        while (!(await reader.read()).done);
      })(),
    ).rejects.toThrow('the render died')
  })
})
