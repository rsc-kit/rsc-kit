// Saying a url does not name a page, from inside a render.
//
//   import { notFound } from '@rsc-kit/core/not-found'
//
//   export default async function PostPage({ params }) {
//     const post = await findPost((await params).slug)
//     if (!post) notFound()
//     ...
//   }
//
// Until this existed, "no such page" could only be decided by the router,
// before anything rendered. But most of the time it is not knowable then: the
// route matched, the url is well-formed, and whether the thing exists is a
// question only the page can ask. The alternative was an error boundary and a
// 500, which tells a crawler the page is broken rather than absent.
//
// Delivery follows the same two windows a redirect has, and for the same
// reason — headers flush when the shell resolves:
//
//   Before the shell — nothing is written yet, so the host answers 404 and
//   renders not-found.tsx. This is where a params check lands, and where a
//   lookup at the top of a page lands.
//
//   After the shell — the status line is gone. React carries an error digest
//   for every server error, so the mark travels there. The browser's boundary
//   takes it for the page's answer, not a failure, and asks the server for
//   not-found.tsx to put where the page was - layouts kept, the url as it is.
//   The page ends with a noindex tag, and a crawler - which is answered with
//   the finished document, see crawler.ts - gets a real 404 regardless.

/**
 * The mark that says an error is a missing page.
 *
 * A property rather than `instanceof`, for the reason this project keeps
 * meeting: the app's components are bundled apart from the engine that renders
 * them, so each side evaluates its own copy of this module and its own copy of
 * the class. `instanceof` is simply false across that seam — the page would
 * render as an unhandled error, and the only clue would be a 500 where a 404
 * was meant.
 */
const MARK = Symbol.for('@rsc-kit/core.not-found-signal')

/**
 * Where a render records that it wants the not-found page.
 *
 * The same scope a redirect records in, reached through the well-known symbol
 * rather than by importing it: this module is evaluated in the app bundle, the
 * engine and the browser, and only one of those should be pulling in the
 * redirect machinery.
 *
 * Recording is necessary because the throw alone does not survive. React
 * catches what a component threw and re-raises its own error, whose message is
 * stripped in production — so the host testing the caught value would work in
 * development and answer 500 in production, which is the worst of the two
 * possible bugs.
 *
 * Recorded when the signal reaches React - the render's onError - and not
 * when it is made. Made is not thrown, and thrown is not uncaught: a page
 * reading something optional with `rpc(...).catch(() => null)` caught a
 * backend's 404, rendered its fallback, and was answered as a missing page
 * because the signal had existed for a moment. A signal that escapes outside
 * a render - a guard, a route handler - reaches the host's own catch intact,
 * and is read there.
 */
const SCOPE = Symbol.for('@rsc-kit/core.redirect-scope')

export function recordNotFound(): void {
  const scope = (globalThis as Record<symbol, unknown>)[SCOPE] as
    | { getStore(): { notFound?: boolean } | undefined }
    | undefined

  const store = scope?.getStore()

  if (store) store.notFound = true
}

/** Thrown to stop rendering a page whose subject does not exist. */
export class NotFoundSignal extends Error {
  constructor(message = 'Not found') {
    super(message)
    this.name = 'NotFoundSignal'
    ;(this as unknown as Record<symbol, boolean>)[MARK] = true
  }
}

/** Whether this is a missing page, whichever copy of the class threw it. */
export function isNotFoundSignal(error: unknown): error is NotFoundSignal {
  return (
    typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[MARK] === true
  )
}

/**
 * The prefix that carries a missing page inside React's error digest.
 *
 * React replaces a server error's message with an opaque digest in production,
 * and the digest is the one part it is guaranteed to transmit. Kept distinct
 * from the redirect prefix so neither is ever read as the other.
 */
const PREFIX = 'RSC_NOT_FOUND'

/** The digest for a missing page, or null for any other error. */
export function notFoundDigest(error: unknown): string | null {
  return isNotFoundSignal(error) ? PREFIX : null
}

/** Whether a digest describes a missing page. */
export function isNotFoundDigest(digest: unknown): boolean {
  return digest === PREFIX
}

/**
 * Answer this url with the not-found page.
 *
 * Never returns: it throws, which stops the component that called it. Do not
 * wrap a call in `try`/`catch` without rethrowing what you do not recognise —
 * swallowing this renders whatever the catch left, as a page that exists.
 *
 * Called above every Suspense boundary, the response is a real 404 carrying
 * not-found.tsx. Called inside one, the shell is already on the wire, so the
 * status stays 200 and the page ends with a noindex tag; the browser then
 * shows not-found.tsx where the page was. A search engine is answered with the finished page, so it
 * gets a real 404 wherever this was called.
 */
export function notFound(): never {
  throw new NotFoundSignal()
}
