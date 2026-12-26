// The payload a document carries for itself - see ../inlineFlight.ts.
//
// The server writes each chunk of the render's payload into the document as a
// data block, and a null once it has finished; the boot script's reader
// (READ_BLOCKS) pushes each onto `self.__rsc_f` as the parser finishes it.
// This turns those into the stream the runtime decodes, as if it had fetched
// it: what arrived before the runtime ran, then each chunk as it is parsed.

/**
 * How long a document may go without growing before it is taken for cut off.
 * The server writes something every STILL_HERE (inlineFlight.ts), however slow
 * the page: Chrome says nothing of a document that broke off, which is
 * 'loading' for ever.
 */
const SILENT = 10_000

interface Queue {
  push(chunk: unknown): number
  length: number
  [index: number]: unknown
}

/**
 * The document's own payload as a response, or null when it carries none -
 * a page from a file the build wrote, a server that writes none - and the
 * runtime fetches it, as it always did.
 */
export function inlinePayload(): Response | null {
  const w = window as unknown as { __rsc_f?: Queue; __rsc_l?: string }
  const queue = w.__rsc_f

  if (!queue || typeof queue.push !== 'function') return null

  const encoder = new TextEncoder()
  const bytes = (chunk: unknown): Uint8Array =>
    typeof chunk === 'string'
      ? encoder.encode(chunk)
      : Uint8Array.from(atob((chunk as { b: string }).b), (c) => c.charCodeAt(0))

  let broke: TypeError | undefined

  const body = new ReadableStream<Uint8Array>({
    // An error drops what is still to be read, so it waits its turn.
    pull(controller) {
      if (broke) controller.error(broke)
    },
    start(controller) {
      let ended = false
      const take = (chunk: unknown) => {
        if (ended) return
        if (chunk === null) {
          ended = true
          clearInterval(watch)
          controller.close()

          return
        }
        controller.enqueue(bytes(chunk))
      }

      let size = -1
      const watch = setInterval(() => {
        const now = document.documentElement.textContent!.length

        if (size === now) finished()
        size = now
      }, SILENT)

      for (let i = 0; i < queue.length; i++) take(queue[i])
      queue.length = 0
      queue.push = (chunk: unknown) => {
        take(chunk)

        return 0
      }

      // A document cut off before the server's end marker: broken, as an
      // answer whose connection dropped is, and the caller goes on as from
      // one - see unbroken() in navigate.ts.
      const finished = () => {
        if (ended) return
        ended = true
        clearInterval(watch)
        broke = new TypeError('Load failed: the document broke off')
        if (controller.desiredSize! > 0) controller.error(broke)
      }

      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', finished, { once: true })
      else finished()
    },
  })

  const headers: Record<string, string> = { 'Content-Type': 'text/x-component', 'X-RSC-Segment-Depth': '0' }

  if (typeof w.__rsc_l === 'string') headers['X-RSC-Layouts'] = w.__rsc_l

  delete w.__rsc_l

  return new Response(body, { headers })
}
