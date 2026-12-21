// A route handler in a folder named like a file served at the root. The
// folder is the url's segment; the build once copied it as that file and
// failed with ENOTSUP.
export function GET() {
  return new Response('# e2e\n\n> Written by a route handler.\n', {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
