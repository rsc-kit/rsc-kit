import { reportClientFailure, throwForFailedPayload } from './errors.js'
import { releaseEarlyClicks } from './earlyClicks.js'
import { reportReachable } from './onlineStore.js'

/**
 * Fetch the payload the page hydrates from, and account for it failing.
 *
 * This is the one request with nothing watching it. A PPR route's shell is
 * real HTML with a 200, so a page whose payload never arrives looks like it
 * loaded and then sits on its Suspense fallbacks indefinitely — no error, no
 * fallback, nothing an app can react to.
 *
 * Kept apart from createViteRscApp because that module imports the Flight
 * browser runtime, which reaches a Vite virtual module that exists only inside
 * a build. Nothing there can be imported by a test, which is how this handling
 * came to have none.
 */
export async function fetchPagePayload(
  url: string,
  fetchImpl: typeof fetch = fetch,
  // Off for a stored payload's asset url: a plain GET, as its preload made,
  // so the browser hands over the preloaded response instead of asking again.
  asPage = true,
): Promise<Response> {
  let response: Response

  try {
    response = await fetchImpl(url, asPage ? { headers: { 'X-RSC': '1' } } : {})
  } catch (err) {
    // Nothing answered, so the app is offline as far as the router is
    // concerned — which is what useOffline reads.
    reportReachable(false)
    reportClientFailure('could not fetch the page payload', err)

    throw err
  }

  // Something answered, whatever it said.
  reportReachable(true)

  try {
    throwForFailedPayload(response)
  } catch (err) {
    reportClientFailure('the server could not render this page', err)

    throw err
  }

  return response
}

/**
 * The payload the page boots from, whose body never fails.
 *
 * The connection can break after the answer has begun. The rows that had not
 * arrived then reject inside the hydrated tree, no error.tsx is above them,
 * and React unmounts a page the visitor was already reading. A row still
 * pending leaves the server's HTML where it is, so a break is never passed on:
 * payloadAgain.ts asks for the rest, and the bytes already handed on are
 * skipped. That is a file of its own, for only a page that broke needs it.
 */
export async function bootPayload(
  url: string,
  stored: boolean,
  fetchImpl: typeof fetch = fetch,
  pause = (ms: number): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<Response> {
  const again = async (error: unknown): Promise<Response> => {
    // Links load documents until the page has what it needs to hydrate.
    releaseEarlyClicks()

    for (;;) {
      // Lost with the rest of the connection, it is asked for again too.
      const file = await import('./payloadAgain.js').catch(() => null)

      if (file) return file.payloadAgain(url, stored, error, fetchImpl, pause)

      await pause(5000)
    }
  }

  const asked = fetchPagePayload(url, fetchImpl, !stored)
  const response = await (stored ? asked.catch(again) : asked)

  if (!response.body) return response

  let reader = response.body.getReader()
  let given = 0
  let skip = 0

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        try {
          const { done, value } = await reader.read()

          if (done) return controller.close()

          const fresh = value.subarray(skip)

          skip -= value.length - fresh.length
          if (!fresh.length) continue

          given += fresh.length

          return controller.enqueue(fresh)
        } catch (error) {
          reader = (await again(error)).body!.getReader()
          skip = given
        }
      }
    },
  })

  return new Response(body, response)
}
