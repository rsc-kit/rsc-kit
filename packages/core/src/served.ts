/**
 * What instrumentation.ts's onRequest() is told, once a response is over.
 *
 * "Over" is the part an app cannot see for itself: a page streams, so the
 * handler has long returned when the last byte leaves, and a visitor who
 * closes the tab mid-stream ends it early. Only the engine holds the body, so
 * only the engine can say which happened, and when.
 */
import { concat, READY_BYTES, readyBody } from './readyBody.js'
import { requestUrl } from './requestUrl.js'

export interface ServedRequest {
  method: string
  /** The url's path, never its query string: a query carries what people typed. */
  pathname: string
  status: number
  /** From the request arriving to the last byte sent, or to the stream ending early. */
  durationMs: number
  /** The client went away before the body was sent - a closed tab, a navigation elsewhere. */
  aborted: boolean
  /** The render failed: the handler threw, or the body errored partway. */
  error?: unknown
  /**
   * Only the headers instrumentation.ts names in `onRequestHeaders`, by
   * lowercase name, and only those the request had. Nothing else is passed:
   * not cookies, not authorization.
   */
  headers: Readonly<Record<string, string>>
}

export type OnRequest = (served: ServedRequest) => unknown

/**
 * Run the handler and call onRequest once the response it answers is over.
 *
 * The body is passed through rather than read, so streaming is untouched: each
 * chunk goes out as it is produced. onRequest is never awaited and a throw
 * from it is reported, not raised - a logger that fails must not fail the page.
 */
export async function observeServed(
  request: Request,
  serve: (request: Request) => Promise<Response>,
  onRequest: OnRequest,
  headerNames: readonly string[] = [],
): Promise<Response> {
  const started = performance.now()
  let reported = false

  const report = (status: number, aborted: boolean, error?: unknown) => {
    if (reported) return
    reported = true

    const served: ServedRequest = {
      method: request.method,
      pathname: requestUrl(request).pathname,
      status,
      durationMs: performance.now() - started,
      aborted,
      headers: pickHeaders(request.headers, headerNames),
      ...(error === undefined ? {} : { error }),
    }

    try {
      Promise.resolve(onRequest(served)).catch(failed)
    } catch (thrown) {
      failed(thrown)
    }
  }

  let response: Response

  try {
    response = await serve(request)
  } catch (error) {
    report(500, false, error)
    throw error
  }

  if (!response.body) {
    report(response.status, false)
    return response
  }

  const reader = response.body.getReader()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()

        if (done) {
          controller.close()
          report(response.status, false)
        } else {
          controller.enqueue(value)
        }
      } catch (error) {
        controller.error(error)
        report(response.status, false, error)
      }
    },
    cancel(reason) {
      report(response.status, true)
      return reader.cancel(reason)
    },
  })

  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
}

function pickHeaders(headers: Headers, names: readonly string[]): Readonly<Record<string, string>> {
  const picked: Record<string, string> = {}

  for (const name of names) {
    const value = headers.get(name)
    if (value !== null) picked[name.toLowerCase()] = value
  }

  return Object.freeze(picked)
}

function failed(error: unknown): void {
  console.error('[rsc-kit] instrumentation.ts onRequest() failed:', error)
}

/** What srvx puts on a request under Bun: the server that took it. */
type BunTimeout = { timeout(request: Request, seconds: number): void }

/**
 * Bun's own idle timeout, which a connection goes back to once its response
 * is over. Nothing sets another: not Nitro's bun preset, not srvx.
 */
const BUN_IDLE_SECONDS = 10

/**
 * Let a response be quiet for as long as its render takes, under Bun.
 *
 * Bun.serve() closes a connection that has written nothing for its
 * idleTimeout - 10 s - and mid-response too. A page whose shell had gone out
 * and whose Suspense boundary waited on a slow API call lost the rest of
 * it: the browser read a cut stream, and the route's error boundary replaced
 * a page Node would have finished late. A render decides how long it takes,
 * so the timer is off while the
 * response is open.
 *
 * Only while: Bun keeps a per-request timeout for the connection after the
 * response, and 0 left a kept-alive socket that nobody used open forever. The
 * timer goes back to Bun's own when the body ends, or the client leaves.
 *
 * Not under Node, whose server does not time a response out, and not when
 * the request did not come through srvx.
 */
export async function quietAllowed(
  request: Request,
  serve: (request: Request) => Promise<Response>,
): Promise<Response> {
  const server = (request as { runtime?: { bun?: { server?: Partial<BunTimeout> } } }).runtime?.bun?.server

  if (typeof server?.timeout !== 'function') return serve(request)

  const timer = server as BunTimeout
  let restored = false
  const restore = () => {
    if (restored) return
    restored = true

    try {
      timer.timeout(request, BUN_IDLE_SECONDS)
    } catch {
      // The socket is gone already: nothing is left to time.
    }
  }

  timer.timeout(request, 0)

  let response: Response

  try {
    response = await serve(request)
  } catch (error) {
    restore()
    throw error
  }

  if (!response.body) {
    restore()
    return response
  }

  const answer = { status: response.status, statusText: response.statusText, headers: response.headers }
  const ready = await readyBody(response.body, READY_BYTES)

  // Finished, so there is nothing to be quiet about - and Bun sends bytes for
  // about a third of what a stream read through JavaScript costs it.
  if (ready.ended) {
    restore()

    return new Response(concat(ready.chunks, ready.size) as unknown as BodyInit, answer)
  }

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of ready.chunks) controller.enqueue(chunk)
    },
    async pull(controller) {
      try {
        const { done, value } = await ready.next()

        if (done) {
          restore()
          controller.close()
        } else {
          controller.enqueue(value)
        }
      } catch (error) {
        restore()
        controller.error(error)
      }
    },
    cancel(reason) {
      restore()
      return ready.cancel(reason)
    },
  })

  return new Response(body, answer)
}
