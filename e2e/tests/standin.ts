// Another site, for tests/handoff.spec.ts: a page on another origin, which
// sends no CORS headers, as an OAuth provider's sign-in is.
Bun.serve({
  port: 4610,
  fetch(request) {
    const { pathname } = new URL(request.url)

    if (pathname === '/oauth/authorize') {
      return new Response('<!doctype html><h1>gitlab sign in</h1>', { headers: { 'content-type': 'text/html' } })
    }

    return new Response('not here', { status: 404 })
  },
})
