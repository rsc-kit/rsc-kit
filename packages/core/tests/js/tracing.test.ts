// Spans through @opentelemetry/api, against the real SDK.
//
// Registered here without a context manager, on purpose: that is a Worker,
// or any SDK that does not install one, and OpenTelemetry's own active
// context then never follows an await. Every span below still has the
// parent it should, because the engine keeps the chain itself.

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { propagation, SpanStatusCode, trace } from '@opentelemetry/api'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace-base'
import { endsWith, inRequestSpan, inSpan, inStreamSpan, routePattern, tracedEngine } from '../../src/tracing'
import { httpHostCalls } from '../../src/hostCalls'
import { RedirectSignal } from '../../src/redirectDigest'
import type { RscEngine } from '../../src/host'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('tracing.test.ts')

const exporter = new InMemorySpanExporter()
const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })

const named = (name: string): ReadableSpan[] => exporter.getFinishedSpans().filter((s) => s.name === name)
const one = (name: string): ReadableSpan => {
  const spans = named(name)

  expect(spans).toHaveLength(1)

  return spans[0]!
}
const parentOf = (span: ReadableSpan) => span.parentSpanContext?.spanId
const streamOf = (...chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
      controller.close()
    },
  })

describe('with no SDK registered', () => {
  test('a stream is handed back as it came, and nothing is recorded', async () => {
    const stream = streamOf('a')
    const result = await inStreamSpan(
      'rsc-kit.render',
      {},
      async () => ({ stream }),
      (r) => r.stream,
      (r, s) => ({ ...r, stream: s }),
    )

    expect(result.stream).toBe(stream)
    expect(await inSpan('rsc-kit.action', {}, async () => 42)).toBe(42)
  })
})

describe('with an SDK registered', () => {
  beforeAll(() => {
    trace.setGlobalTracerProvider(provider)
    propagation.setGlobalPropagator(new W3CTraceContextPropagator())
  })

  afterEach(() => exporter.reset())

  afterAll(() => {
    trace.disable()
    propagation.disable()
  })

  test("a render's span lasts until its stream is read to the end, inside the request's", async () => {
    let read = ''
    const response = await inRequestSpan(new Request('https://app.test/posts/42'), async () => {
      const { stream } = await inStreamSpan(
        'rsc-kit.render',
        { 'rsc_kit.page': 'posts/[id]/page' },
        async () => ({ stream: streamOf('<p>', 'hi</p>') }),
        (r) => r.stream,
        (r, s) => ({ ...r, stream: s }),
      )

      // Not over yet: nothing has been read.
      expect(named('rsc-kit.render')).toHaveLength(0)

      return new Response(stream, { status: 200 })
    })

    read = await response!.text()

    expect(read).toBe('<p>hi</p>')

    const request = one('GET')
    const render = one('rsc-kit.render')

    expect(request.attributes['http.response.status_code']).toBe(200)
    expect(render.spanContext().traceId).toBe(request.spanContext().traceId)
    expect(parentOf(render)).toBe(request.spanContext().spanId)
  })

  test('a visitor who leaves mid-stream ends the span as cancelled', async () => {
    const stream = endsWith(new ReadableStream({ pull() {} }), trace.getTracer('t').startSpan('rsc-kit.render'))

    await stream.cancel('gone')

    expect(one('rsc-kit.render').attributes['rsc_kit.cancelled']).toBe(true)
  })

  test('a trace that arrived with the request is continued', async () => {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'

    await inRequestSpan(
      new Request('https://app.test/', { headers: { traceparent: `00-${traceId}-00f067aa0ba902b7-01` } }),
      async () => null,
    )

    const request = one('GET')

    expect(request.spanContext().traceId).toBe(traceId)
    expect(parentOf(request)).toBe('00f067aa0ba902b7')
    expect(request.attributes['rsc_kit.passed_on']).toBe(true)
  })

  test('spans are flushed through waitUntil once the response is over', async () => {
    const kept: Promise<unknown>[] = []
    let flushed = 0
    const flush = provider.forceFlush.bind(provider)

    provider.forceFlush = async () => {
      flushed++
      await flush()
    }

    try {
      const response = await inRequestSpan(
        new Request('https://app.test/'),
        async () => new Response('body'),
        (work) => kept.push(work),
      )

      expect(kept).toHaveLength(1)
      expect(flushed).toBe(0)

      await response!.text()
      await Promise.all(kept)

      expect(flushed).toBe(1)
    } finally {
      provider.forceFlush = flush
    }
  })

  test("a redirect is the page's answer, not an error; a throw is", async () => {
    await expect(
      inSpan('rsc-kit.action', {}, async () => {
        throw new RedirectSignal('/login', 303)
      }),
    ).rejects.toThrow()
    await expect(
      inSpan('rsc-kit.middleware', {}, async () => {
        throw new Error('database down')
      }),
    ).rejects.toThrow()

    const redirected = one('rsc-kit.action')
    const failed = one('rsc-kit.middleware')

    expect(redirected.status.code).not.toBe(SpanStatusCode.ERROR)
    expect(redirected.attributes['rsc_kit.outcome']).toBe('redirect')
    expect(failed.status.code).toBe(SpanStatusCode.ERROR)
    expect(failed.events.some((e) => e.name === 'exception')).toBe(true)
  })

  test('each backend call is a span, and the backend is sent its traceparent', async () => {
    const seen: Record<string, string>[] = []
    const call = httpHostCalls({
      endpoint: 'http://127.0.0.1:9999/__rsc/host-call',
      secret: 's3cret',
      fetch: (async (_url: unknown, init: RequestInit) => {
        seen.push(init.headers as Record<string, string>)
        const body = JSON.parse(String(init.body))

        return Response.json(
          body.calls
            ? { replies: body.calls.map((c: { function: string }) => ({ result: c.function })) }
            : { result: body.function },
        )
      }) as unknown as typeof fetch,
    })

    await inSpan('rsc-kit.render', {}, async () => {
      // Two reads in one tick: still one request, a batch.
      expect(await Promise.all([call('Orders.recent'), call('Users.current')])).toEqual([
        'Orders.recent',
        'Users.current',
      ])
    })

    const render = one('rsc-kit.render')
    const calls = named('rsc-kit.rpc')

    expect(seen).toHaveLength(1)
    expect(calls.map((c) => c.attributes['rpc.method']).sort()).toEqual(['Orders.recent', 'Users.current'])

    for (const c of calls) {
      expect(parentOf(c)).toBe(render.spanContext().spanId)
      expect(c.attributes['rsc_kit.batch_size']).toBe(2)
      expect(c.attributes['rsc_kit.status']).toBe(200)
    }

    // The batch carries its first call's context: the backend's span is that call's child.
    const first = calls.find((c) => c.attributes['rpc.method'] === 'Orders.recent')!

    expect(seen[0]!.traceparent).toBe(`00-${render.spanContext().traceId}-${first.spanContext().spanId}-01`)
  })

  test('the engine: a render, an action and a query are spans named for what they ran', async () => {
    const engine = {
      installHostFn() {},
      handleRscStream: async () => ({ stream: streamOf('payload'), segmentDepth: 0 }),
      handleRscHtmlStream: async () => ({ htmlStream: streamOf('<html>') }),
      handleAction: async () => ({ stream: streamOf('result') }),
      handleQuery: async (id: string) =>
        id === 'refused' ? { status: 403, message: 'No.' } : { stream: streamOf('rows'), cacheControl: 'private' },
    } as unknown as RscEngine
    const traced = tracedEngine(engine)

    await new Response((await traced.handleRscHtmlStream('posts/[id]/page')).htmlStream).text()
    await new Response((await traced.handleAction('a1b2#save', 'body')).stream).text()
    await traced.handleQuery!('refused', '[]', 'page')

    const render = one('rsc-kit.render')

    expect(render.attributes).toMatchObject({ 'rsc_kit.page': 'posts/[id]/page', 'rsc_kit.render.output': 'html' })
    expect(one('rsc-kit.action').attributes['rsc_kit.action']).toBe('a1b2#save')
    expect(one('rsc-kit.query').attributes).toMatchObject({ 'rsc_kit.query': 'refused', 'rsc_kit.status': 403 })
  })
})

test('a route is named by its pattern, not its url', () => {
  expect(
    routePattern({
      component: 'x',
      segments: [
        { type: 'static', value: 'posts' },
        { type: 'param', value: 'id' },
        { type: 'catchAll', value: 'rest' },
      ],
    } as never),
  ).toBe('/posts/[id]/[...rest]')
})
