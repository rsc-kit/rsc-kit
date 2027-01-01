import { kept, keptRecovered } from './keptError.js'
import { reportReachable } from './onlineStore.js'
import { loadDocumentOnce } from './staleAssets.js'

/** Across every break of this document: one that comes and breaks each time is asked for slowly too. */
let tries = 0

/**
 * The boot payload again, after it broke off or never came - see bootPayload.
 *
 * A stored payload is a file named by its content, so it is asked for until it
 * comes. A page's own url is rendered per request, and a second render does
 * not continue the first: there the document is loaded again, once, and the
 * page stays as it is until then.
 */
export async function payloadAgain(
  url: string,
  stored: boolean,
  error: unknown,
  fetchImpl: typeof fetch,
  pause: (ms: number) => Promise<unknown>,
): Promise<Response> {
  if (!stored) {
    kept(error, null)
    if (navigator.onLine !== false) loadDocumentOnce()

    return new Promise(() => {})
  }

  for (;;) {
    // Kept once, when asking again was no help.
    if (tries === 1) kept(error, null)
    await pause(tries++ ? 5000 : 300)

    // Past the caches: one may hold the half that came.
    const response = await fetchImpl(url, { cache: 'reload' }).catch(() => null)

    if (response?.ok) {
      reportReachable(true)

      return response
    }

    // The server does not have it: a deploy replaced the build.
    if (response && response.status < 500 && loadDocumentOnce()) keptRecovered(error)
  }
}
