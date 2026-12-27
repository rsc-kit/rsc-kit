// Compression for what the host answers, where nothing in front of it will.
//
// Behind Cloudflare, Vercel or nginx the platform compresses and this never
// runs. A bun or node server answering the internet by itself sent every
// byte raw - a 90 kB document and 145 kB of stylesheet at their full size -
// and that alone was the mobile Lighthouse regression a port measured:
// first paint at 3.8 s where 1.2 s was the baseline. Public assets are
// precompressed by the build and served by Nitro with their encoding; the
// pages, payloads, stored answers and api routes come through here.
//
// gzip, flushed on every chunk. A streamed page is a shell followed by the
// holes as they fill, and a compressor left to its own buffer would hold
// the shell back until enough had accumulated - so each write is flushed
// out, which costs a little ratio and keeps the stream a stream.

import { deflate } from './compressRuntime.js'
import { concat, READY_BYTES, readyNow } from './readyBody.js'

/** What is worth compressing: text of every kind, and the formats that are text. */
const COMPRESSIBLE =
  /^(?:text\/|application\/(?:json|javascript|xml|manifest\+json|rss\+xml|atom\+xml)|image\/svg\+xml)/i

/** Answers too small to be worth a compressor's frame. */
const MIN_BYTES = 1024

/**
 * How long a body that has begun is given to end, or to reach MIN_BYTES,
 * before it is taken to be streaming.
 *
 * A complete answer built from a string ends in the same turn it starts, so
 * this is only ever spent on one that is still being written. Waiting for it
 * to finish was the bug: a client navigation that skips every layout sends a
 * shell under a kilobyte and then the page's slow data, and the shell sat in
 * the peek until that data was in. The loading state it carried reached
 * nobody, and the old page stayed on screen the whole time.
 */
const PEEK_MS = 5

/**
 * Answers compressed once - stored pages, and the copies of kept pages - so
 * the same bytes go to every visitor who accepts gzip.
 *
 * Bounded by what they hold, least recently used first. Cleared wholesale at
 * a count, a site with more stored files than the count recompressed on
 * every request once it was past it; and a count says nothing about memory.
 */
const stored = new Map<string, Uint8Array>()
let storedBytes = 0

const STORED_BYTES = 32 * 1024 * 1024
const STORED_ENTRIES = 10_000

function storedGet(key: string): Uint8Array | undefined {
  const bytes = stored.get(key)

  if (bytes === undefined) return undefined

  // Re-inserted, so the Map's order is least recently used first.
  stored.delete(key)
  stored.set(key, bytes)

  return bytes
}

function storedSet(key: string, bytes: Uint8Array): void {
  const size = key.length + bytes.byteLength
  const had = stored.get(key)

  if (had !== undefined) {
    stored.delete(key)
    storedBytes -= key.length + had.byteLength
  }

  if (size > STORED_BYTES) return

  stored.set(key, bytes)
  storedBytes += size

  while (storedBytes > STORED_BYTES || stored.size > STORED_ENTRIES) {
    const [oldest, held] = stored.entries().next().value!

    stored.delete(oldest)
    storedBytes -= oldest.length + held.byteLength
  }
}

function acceptsGzip(request: Request): boolean {
  const accept = request.headers.get('accept-encoding') ?? ''

  return /(?:^|,)\s*(?:gzip|\*)\s*(?:;\s*q=(?!0(?:\.0*)?\s*(?:,|$)))?/i.test(accept)
}

/** Whether this answer is one to compress at all. */
export function shouldCompress(request: Request, response: Response): boolean {
  return wouldCompress(request, response) && response.body !== null
}

/**
 * shouldCompress() without asking for the body, which is asked last: on
 * Node, a Response is srvx's, and reading its body is what builds the real
 * one underneath. A stored page already compressed never needs that - its
 * bytes are in hand - and building it was most of what serving one cost.
 */
function wouldCompress(request: Request, response: Response): boolean {
  if (request.method === 'HEAD') return false
  if (response.status === 204 || response.status === 304 || response.status < 200) return false
  if (response.headers.has('content-encoding')) return false
  if (/\bno-transform\b/i.test(response.headers.get('cache-control') ?? '')) return false
  const type = response.headers.get('content-type') ?? ''

  if (!COMPRESSIBLE.test(type)) return false
  // A stream of events is text, and must not be compressed: each message is
  // a few bytes that has to reach the browser the moment it is written, and
  // a compressor between them delivered nothing at all - not even headers -
  // to a browser that sent Accept-Encoding: gzip, which is every browser.
  if (/^text\/event-stream\b/i.test(type)) return false

  const length = Number(response.headers.get('content-length'))

  if (Number.isFinite(length) && length > 0 && length < MIN_BYTES) return false

  return acceptsGzip(request)
}

function withEncoding(response: Response, body: BodyInit): Response {
  const headers = new Headers(response.headers)

  headers.set('Content-Encoding', 'gzip')
  headers.delete('Content-Length')

  const vary = headers.get('Vary')

  if (!vary) headers.set('Vary', 'Accept-Encoding')
  else if (!/\baccept-encoding\b/i.test(vary) && vary.trim() !== '*') headers.set('Vary', vary + ', Accept-Encoding')

  return new Response(body, { status: response.status, statusText: response.statusText, headers })
}

/**
 * The response, gzipped if the request accepts it and the answer is worth it.
 *
 * `storedKey` names an answer whose bytes are the same for every visitor -
 * a file the build wrote, or a page the engine kept - so it is compressed
 * once and kept; everything else is streamed through the compressor as it
 * is produced.
 */
export async function compressed(request: Request, response: Response, storedKey?: string): Promise<Response> {
  if (!wouldCompress(request, response)) return response

  if (storedKey !== undefined) {
    const bytes = storedGet(storedKey)

    if (bytes) return withEncoding(response, bytes as unknown as BodyInit)
  }

  if (response.body === null) return response

  const gzip = await deflate()

  if (!gzip) return response

  if (storedKey !== undefined) {
    const bytes = await gzip.whole(new Uint8Array(await response.arrayBuffer()))

    storedSet(storedKey, bytes)

    return withEncoding(response, bytes as unknown as BodyInit)
  }

  // A Response made from a string or JSON carries no Content-Length for the
  // check above to read, so the body is peeked: what arrives before the
  // first kilobyte decides. An answer that ends inside it - /api/health, a
  // 15-byte "ok" - goes out as it was; anything longer is compressed from
  // its first byte, the peeked part included, and keeps streaming.
  //
  // The first chunk is waited for however long it takes, since it is the
  // first byte. After it, only PEEK_MS: a body still being written after
  // that is a stream, and a stream is compressed from its first chunk - its
  // shell must not wait for the rest of it to decide a question of size.
  const reader = response.body!.getReader()
  const peeked: Uint8Array[] = []
  let size = 0
  let ended = false
  // A read that lost the race is still a read: the next chunk is its, and
  // asking again would skip one.
  let pending: ReturnType<typeof reader.read> | null = null

  while (size < READY_BYTES) {
    const read = pending ?? reader.read()

    pending = read

    // Past the first kilobyte nothing is waited for: a finished answer is
    // read to its end, so it can be compressed at once.
    const result = size === 0 ? await read : size < MIN_BYTES ? await within(read, PEEK_MS) : await readyNow(read)

    if (result === null) break

    pending = null

    if (result.done) {
      ended = true
      break
    }

    peeked.push(result.value)
    size += result.value.byteLength
  }

  if (ended) {
    const bytes = concat(peeked, size)

    if (size >= MIN_BYTES) return withEncoding(response, (await gzip.whole(bytes)) as unknown as BodyInit)

    return new Response(size === 0 ? null : (bytes as unknown as BodyInit), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }

  const rest = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of peeked) controller.enqueue(chunk)
    },
    async pull(controller) {
      const read = pending ?? reader.read()

      pending = null

      const { done, value } = await read

      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })

  return withEncoding(response, gzip.stream(rest))
}

/** What the promise settles with, or null if it has not within `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  // A finished answer is over already, and a timer for each was a good part
  // of what answering a small one cost.
  const now = await readyNow(promise)

  if (now !== null) return now

  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** For a test, or a redeploy that reuses the process: forget the stored bytes. */
export function forgetCompressed(): void {
  stored.clear()
  storedBytes = 0
}

/** For a test: how many answers are held compressed, and their size. */
export function compressedHeld(): { entries: number; bytes: number } {
  return { entries: stored.size, bytes: storedBytes }
}
