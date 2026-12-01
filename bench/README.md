# Bakeoff

The same two pages in Next 16, TanStack Start and rsc-kit, production builds,
one machine, measured the same way. Re-run it with `bun run.ts` after
`npm install && npm run build` in each app directory.

## What is measured

Two pages, identical markup in every framework, fifty rows from an in-memory
array (`shared/data.ts`) so the framework is what varies:

- `/static` — a heading and the list. Nothing reads the request.
- `/dynamic` — the same, plus `Hello, {user}` from a cookie. Each framework's
  own way of a per-request page: Next renders the route on demand; Start runs
  a server function in the loader; rsc-kit stores a shell and streams the rest
  (a `loading.tsx` beside the page, which is what its build asks for).

A fifth row is rsc-kit with prerendering off — every page rendered live, an
internal switch (`RSC_PRERENDER=0`) that exists for the build's own reasons —
to answer whether opting out of the build costs anything.

Each server is started in production mode, warmed with 300 requests, then hit
with `oha -z 10s -c 50` per page. **TTFB** is the number that matters for a
streamed page — it finishes when its slowest boundary does, and what a
visitor feels is when it starts — so the table reports first-byte
percentiles, and full-response p50 beside them. **js kB** is every `<script>`
and `modulepreload` the document names, fetched and gzipped, summed: the
transfer before the page can be interactive.

## Machine

Apple M1, 8 cores, macOS. Load generator on the same machine, over loopback.
Single process everywhere: `next start`, Nitro's node server, Bun. Node
24.22, Bun 1.4.5, Next 16.3.5, `@tanstack/react-start` 1.168, `@rsc-kit/core`
0.50.0. Run on 2026-11-30. The numbers compare shapes on one machine; they are not a claim about
your hardware.

## Results

Three pages now: `/dynamic-ppr` is the per-request page written the way an
RSC framework wants it — only the greeting is inside a `<Suspense>`, so the
list lives in the stored shell and only the greeting is rendered per visitor.
Next 16 does the same with `cacheComponents: true` (and, with that on, refuses
the plain `/dynamic` for the same reason rsc-kit does, until it has a
`loading.tsx`). Start has no partial prerender, so its row is the same page
rendered whole per request.

| server | page | req/s | TTFB p50 ms | TTFB p99 ms | html kB gz | js kB gz (files) | RSS idle MB | RSS peak MB | CPU ms / 1k req |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Next 16 (next start, Node) | `/static` | 4,192 | 8.8 | 16.7 | 3.1 | 170.8 (6) | 296 | 412 | 443 |
| Next 16 (next start, Node) | `/dynamic` | 679 | 10.2 | 50.5 | 3.6 | 170.8 (6) | 296 | 449 | 2172 |
| Next 16 (next start, Node) | `/dynamic-ppr` | 831 | 13.0 | 51.7 | 3.7 | 170.8 (6) | 296 | 452 | 1854 |
| TanStack Start (Nitro, Node) | `/static` | 4,938 | 8.8 | 23.3 | 1.7 | 108.4 (3) | 105 | 304 | 256 |
| TanStack Start (Nitro, Node) | `/dynamic` | 5,172 | 8.6 | 19.4 | 1.7 | 108.5 (3) | 105 | 283 | 233 |
| TanStack Start (Nitro, Node) | `/dynamic-ppr` | 5,476 | 8.2 | 18.5 | 1.7 | 108.5 (3) | 105 | 268 | 222 |
| rsc-kit (Nitro, Node) | `/static` | 16,048 | 3.0 | 6.0 | 0.9 | 0.0 (0) | 88 | 131 | 65 |
| rsc-kit (Nitro, Node) | `/dynamic` | 1,873 | 6.6 | 11.4 | 3.7 | 89.1 (10) | 88 | 261 | 893 |
| rsc-kit (Nitro, Node) | `/dynamic-ppr` | 2,365 | 5.9 | 11.9 | 3.6 | 88.9 (9) | 88 | 269 | 701 |
| rsc-kit, gzip off (Node) | `/static` | 12,669 | 3.6 | 7.8 | 0.9 | 0.0 (0) | 89 | 148 | 82 |
| rsc-kit, gzip off (Node) | `/dynamic` | 2,233 | 9.9 | 39.6 | 3.7 | 89.1 (10) | 89 | 248 | 493 |
| rsc-kit, gzip off (Node) | `/dynamic-ppr` | 2,751 | 7.9 | 32.2 | 3.6 | 88.9 (9) | 89 | 261 | 372 |
| rsc-kit (Nitro, Bun) | `/static` | 30,657 | 1.5 | 3.3 | 0.9 | 0.0 (0) | 101 | 111 | 33 |
| rsc-kit (Nitro, Bun) | `/dynamic` | 2,932 | 11.9 | 19.6 | 3.7 | 89.1 (10) | 101 | 151 | 642 |
| rsc-kit (Nitro, Bun) | `/dynamic-ppr` | 3,333 | 8.8 | 20.4 | 3.6 | 88.9 (9) | 101 | 125 | 560 |
| rsc-kit, prerender off (Node) | `/static` | 1,958 | 7.6 | 11.7 | 3.1 | 88.9 (9) | 93 | 279 | 840 |
| rsc-kit, prerender off (Node) | `/dynamic` | 1,888 | 7.9 | 14.0 | 3.2 | 89.1 (10) | 93 | 272 | 831 |
| rsc-kit, prerender off (Node) | `/dynamic-ppr` | 1,796 | 7.9 | 23.5 | 3.2 | 88.9 (9) | 93 | 246 | 844 |

**RSS** is the resident memory of the server's whole process tree (`next
start` forks a worker), idle after the warm-up and at its peak during the
ten seconds. **CPU ms / 1k req** is CPU time the tree consumed during the
run divided by requests served — what a request costs, with throughput
divided out.

## What it says

**Against Next, on the same Node, rsc-kit is ahead on every row.** The
static page: 16,000 req/s to 4,200, a 3 ms first byte to 9, and **no
JavaScript** against Next's 171 kB in six files. The per-request page
written with a stored shell: 2,400 req/s to 830, and a first byte of 6 ms at
p50 and 12 at p99 against Next's 13 and 52 - the shell leaves before
anything per-request has run. It ships 89 kB of JavaScript to Next's 171.
Idle, rsc-kit is an 88 MB process; Next is 296 before it has served a
request.

**Against Start, the static page is the difference.** 16,000 req/s to
4,900, and 0 kB to 108. On a page rendered per request Start is ahead on
throughput - one SSR pass where an RSC framework makes two, flight and then
HTML - while rsc-kit's first byte is the sooner: 6 ms to 8, and 12 to 19 at
p99.

Start sends its pages uncompressed whatever the client asks; Next and
rsc-kit gzip theirs. The `gzip off` row is rsc-kit measured the way Start is
served, without `Accept-Encoding`: 2,751 req/s on `/dynamic-ppr` at 372 ms of
CPU per thousand, against 701 with gzip - compression is about half of what a
rendered page costs. The static row goes the other way, 12,669 against
16,048, because a stored page is kept gzipped and served as it is, and
without it more bytes go out.

**Since 0.16 the per-request rows have slowed.** `/dynamic-ppr` on Node was
4,000 req/s at 257 ms of CPU per thousand requests, and is 2,400 at 701; the
page went from 81 kB in four files to 89 in nine. The first byte went the
other way, 11.5 ms to 5.9. The static rows did not move. Two changes took
it, both on purpose. 0.19 gzips every response, which the load generator
asks for: about 4,200 to 3,450 req/s, with the HTML byte for byte the same.
0.30 puts the page's payload in the document, so a visit is one request where
it was two - the HTML doubled, and gzip has twice as much to do, about 3,250
to 2,400. Counted per visit, the second request included, 0.30 costs less
CPU than 0.29 did; this table times only the first.

**Opting out of the build costs 8× on the page that could have been
stored.** With prerendering off the static page renders live at 2,000 req/s
and an 8 ms first byte, against 16,000 and 3 ms stored, and ships 89 kB of
runtime it did not need. That is why there is no public switch for it, and
`connection()` - one page, one declaration - is the way to opt a page out.

**RSS** is the resident memory of the server's whole process tree (`next
start` forks a worker), idle after the warm-up and at its peak during the
ten seconds. **CPU ms / 1k req** is CPU time the tree consumed during the
run divided by requests served - what a request costs, with throughput
divided out.

## Caveats, stated plainly

- One machine, loopback, the load generator sharing the CPU. Absolute
  numbers will differ on a server; the ratios are what to read.
- Single process each. `next start` and Nitro can cluster; so can Bun. None
  did here.
- Fifty rows is a small page. A heavy page shifts every row toward render
  time and narrows the static gap in relative terms — the file is still a
  file.
- Start's `/dynamic` runs a server function in its loader; a page that
  awaited a real database would add that cost to every framework equally.
- `cacheComponents: true` is on for Next, so its rows are its partial
  prerender mode; without it `/dynamic-ppr` would render whole per request.
- Not measured: hydration time, navigation, or anything a browser does.
  `js kB` is the proxy for it.
