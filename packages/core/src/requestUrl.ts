/**
 * A request's url, parsed once.
 *
 * One request was parsed by the tracing span, the host's router, the page
 * href, the compression check and the logger in turn - a few percent of a
 * stored page's time, spent producing the same object. Kept per Request, so
 * a request rebuilt along the way (withoutPayloadKey) is parsed again, once.
 *
 * Shared, so read it and never write to it: a caller that wants a different
 * url makes its own with `new URL(...)`.
 */
const parsed = new WeakMap<Request, URL>()

export function requestUrl(request: Request): URL {
  let url = parsed.get(request)

  if (url === undefined) {
    url = new URL(request.url)
    parsed.set(request, url)
  }

  return url
}
