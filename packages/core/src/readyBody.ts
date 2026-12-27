/**
 * How many turns of the microtask queue a chunk that is already there may
 * take to be read. Bun takes two to say a finished body is over.
 */
const TURNS = 4

/** How much of a body is read ahead to find that it is finished: past this, it is sent as a stream. */
export const READY_BYTES = 256 * 1024

/** What a read gives, if it is there now - or null if it has to be waited for, or fails. */
export async function readyNow<T>(read: Promise<T>): Promise<T | null> {
  let value: { is: T } | null = null

  read.then(
    (is) => (value = { is }),
    () => {},
  )

  for (let turn = 0; turn < TURNS && value === null; turn++) await null

  return (value as { is: T } | null)?.is ?? null
}

export interface ReadyBody {
  /** What was there without waiting, in order. */
  chunks: Uint8Array[]
  size: number
  /** The body is over, and `chunks` is all of it. */
  ended: boolean
  /** The next read - one that was asked for already first, since asking again would skip a chunk. */
  next(): ReturnType<ReadableStreamDefaultReader<Uint8Array>['read']>
  cancel(reason?: unknown): Promise<void>
}

/**
 * As much of a body as can be read without waiting, up to `limit` bytes.
 *
 * A Response does not say whether its body is finished or still being
 * written: Response.json() and a page that streams for a minute both have a
 * ReadableStream. Reading tells them apart, and a finished one can then be
 * sent as its bytes, which costs a server a fraction of what a stream does.
 */
export async function readyBody(body: ReadableStream<Uint8Array>, limit: number): Promise<ReadyBody> {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let ended = false
  let pending: ReturnType<typeof reader.read> | null = null

  while (size < limit) {
    pending = reader.read()

    const result = await readyNow(pending)

    if (result === null) break

    pending = null

    if (result.done) {
      ended = true
      break
    }

    chunks.push(result.value)
    size += result.value.byteLength
  }

  return {
    chunks,
    size,
    ended,
    next() {
      const read = pending ?? reader.read()

      pending = null

      return read
    },
    cancel: (reason) => reader.cancel(reason),
  }
}

export function concat(chunks: Uint8Array[], size: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]!

  const out = new Uint8Array(size)
  let at = 0

  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.byteLength
  }

  return out
}
