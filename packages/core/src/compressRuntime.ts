// The compressor, from whichever runtime has one.
//
// node:zlib on Node and Bun - imported once, lazily, so the host loads on a
// Worker (which has no zlib and needs none: the platform compresses) and
// simply answers uncompressed there. Not the web CompressionStream: neither
// runtime lets a caller flush it per chunk, and a streamed page held back
// in a compressor's buffer is a page that stopped streaming.

export interface Deflater {
  /** One buffer in, one out: for an answer known whole. */
  whole(bytes: Uint8Array): Promise<Uint8Array>
  /** A stream through the compressor, every chunk flushed as it arrives. */
  stream(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array>
}

/** How much is compressed ahead of what the client has read. */
const AHEAD_BYTES = 64 * 1024

/** A chunk this large is compressed at once; a smaller one is joined by what is ready beside it. */
const WORTH_A_FLUSH = 16 * 1024

type Zlib = typeof import('node:zlib')

let loading: Promise<Deflater | null> | null = null

function onWorkers(): boolean {
  return typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers'
}

/**
 * The body's chunks, with small ones that are ready at the same moment as one.
 *
 * Each write is compressed and flushed by itself, and a page's hole comes as
 * several at once - its payload, a script tag of 14 bytes, its markup - so a
 * flush apiece was a fifth of what serving a small page cost. One turn of the
 * event loop is all that is waited, so nothing is held for data still to come.
 */
async function* together(reader: ReadableStreamDefaultReader<Uint8Array>): AsyncGenerator<Uint8Array> {
  let reading = reader.read()

  for (;;) {
    let read = await reading

    if (read.done) return

    const chunks = [read.value]
    let size = read.value.byteLength

    reading = reader.read()

    while (size < WORTH_A_FLUSH) {
      const ready = await Promise.race([reading, new Promise<null>((resolve) => setImmediate(resolve, null))])

      if (ready === null || ready.done) break

      read = ready
      chunks.push(read.value)
      size += read.value.byteLength
      reading = reader.read()
    }

    // Waited for by the next turn, which is where its failure is thrown.
    reading.catch(() => {})

    yield chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size)
  }
}

function deflaterFrom(zlib: Zlib): Deflater {
  return {
    whole(bytes) {
      return new Promise((resolve, reject) => {
        zlib.gzip(bytes, (error, out) => (error ? reject(error) : resolve(new Uint8Array(out))))
      })
    },

    stream(body) {
      const gz = zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH })
      const reader = body.getReader()

      return new ReadableStream<Uint8Array>(
        {
          start(controller) {
            // Paused when the reader is behind, and pull() goes on: a client
            // on a slow line reads at its own pace, and everything compressed
            // ahead of it was held in memory - the whole of a large export,
            // for each of them.
            gz.on('data', (chunk: Buffer) => {
              controller.enqueue(new Uint8Array(chunk))
              if ((controller.desiredSize ?? 0) <= 0) gz.pause()
            })
            gz.on('end', () => controller.close())
            gz.on('error', (error: Error) => controller.error(error))

            void (async () => {
              try {
                for await (const chunk of together(reader)) {
                  // Back-pressure from the compressor: wait for drain rather
                  // than queueing an unbounded amount in front of it.
                  if (!gz.write(chunk)) await new Promise<void>((resolve) => gz.once('drain', resolve))
                }

                gz.end()
              } catch (error) {
                gz.destroy(error as Error)
              }
            })()
          },
          pull() {
            gz.resume()
          },
          cancel(reason) {
            gz.destroy()

            return reader.cancel(reason)
          },
        },
        new ByteLengthQueuingStrategy({ highWaterMark: AHEAD_BYTES }),
      )
    },
  }
}

/** The runtime's compressor, or null where there is none. */
export function deflate(): Promise<Deflater | null> {
  if (loading) return loading

  loading = onWorkers()
    ? Promise.resolve(null)
    : import('node:zlib').then(
        (zlib) => deflaterFrom(zlib),
        () => null,
      )

  return loading
}
