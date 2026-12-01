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
0.51.0. Run on 2026-12-01. The numbers compare shapes on one machine; they are not a claim about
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
| Next 16 (next start, Node) | `/static` | 4,473 | 8.0 | 14.6 | 3.1 | 170.8 (6) | 312 | 433 | 430 |
| Next 16 (next start, Node) | `/dynamic` | 862 | 11.2 | 29.1 | 3.6 | 170.8 (6) | 312 | 479 | 1836 |
| Next 16 (next start, Node) | `/dynamic-ppr` | 954 | 10.3 | 27.4 | 3.7 | 170.8 (6) | 312 | 415 | 1668 |
| TanStack Start (Nitro, Node) | `/static` | 5,468 | 8.1 | 18.2 | 1.7 | 108.4 (3) | 105 | 329 | 240 |
| TanStack Start (Nitro, Node) | `/dynamic` | 5,408 | 8.3 | 18.9 | 1.7 | 108.5 (3) | 105 | 302 | 225 |
| TanStack Start (Nitro, Node) | `/dynamic-ppr` | 5,371 | 8.3 | 18.8 | 1.7 | 108.5 (3) | 105 | 302 | 224 |
| rsc-kit (Nitro, Node) | `/static` | 19,595 | 2.4 | 4.9 | 0.9 | 0.0 (0) | 91 | 144 | 53 |
| rsc-kit (Nitro, Node) | `/dynamic` | 1,789 | 6.4 | 13.2 | 3.7 | 87.5 (10) | 91 | 270 | 941 |
| rsc-kit (Nitro, Node) | `/dynamic-ppr` | 2,258 | 6.0 | 12.1 | 3.7 | 87.3 (9) | 91 | 302 | 747 |
| rsc-kit, gzip off (Node) | `/static` | 16,428 | 2.9 | 5.9 | 0.9 | 0.0 (0) | 91 | 134 | 63 |
| rsc-kit, gzip off (Node) | `/dynamic` | 2,260 | 9.9 | 39.1 | 3.7 | 87.5 (10) | 91 | 284 | 499 |
| rsc-kit, gzip off (Node) | `/dynamic-ppr` | 2,909 | 7.6 | 29.7 | 3.7 | 87.3 (9) | 91 | 288 | 363 |
| rsc-kit (Nitro, Bun) | `/static` | 31,269 | 1.5 | 3.3 | 0.9 | 0.0 (0) | 95 | 107 | 32 |
| rsc-kit (Nitro, Bun) | `/dynamic` | 2,844 | 10.6 | 17.6 | 3.7 | 87.5 (10) | 95 | 153 | 655 |
| rsc-kit (Nitro, Bun) | `/dynamic-ppr` | 3,116 | 9.4 | 19.1 | 3.7 | 87.3 (9) | 95 | 129 | 603 |
| rsc-kit, prerender off (Node) | `/static` | 1,877 | 8.2 | 12.8 | 3.1 | 87.3 (9) | 105 | 280 | 865 |
| rsc-kit, prerender off (Node) | `/dynamic` | 1,855 | 8.1 | 13.5 | 3.2 | 87.5 (10) | 105 | 280 | 846 |
| rsc-kit, prerender off (Node) | `/dynamic-ppr` | 1,895 | 7.9 | 12.9 | 3.2 | 87.3 (9) | 105 | 278 | 805 |

**RSS** is the resident memory of the server's whole process tree (`next
start` forks a worker), idle after the warm-up and at its peak during the
ten seconds. **CPU ms / 1k req** is CPU time the tree consumed during the
run divided by requests served — what a request costs, with throughput
divided out.

## What it says

**Against Next, on the same Node, rsc-kit is ahead on every row.** The
static page: 19,600 req/s to 4,500, a 2.4 ms first byte to 8, and **no
JavaScript** against Next's 171 kB in six files. The per-request page
written with a stored shell: 2,300 req/s to 950, and a first byte of 6 ms at
p50 and 12 at p99 against Next's 10 and 27 - the shell leaves before
anything per-request has run. It ships 87 kB of JavaScript to Next's 171.
Idle, rsc-kit is a 91 MB process; Next is 312 before it has served a
request.

**Against Start, the static page is the difference.** 19,600 req/s to
5,500, and 0 kB to 108. On a page rendered per request Start is ahead on
throughput - one SSR pass where an RSC framework makes two, flight and then
HTML - while rsc-kit's first byte is the sooner: 6 ms to 8, and 12 to 19 at
p99.

Start sends its pages uncompressed whatever the client asks; Next and
rsc-kit gzip theirs. The `gzip off` row is rsc-kit measured the way Start is
served, without `Accept-Encoding`: 2,909 req/s on `/dynamic-ppr` at 363 ms of
CPU per thousand, against 747 with gzip - compression is about half of what a
rendered page costs. The static row goes the other way, 16,428 against
19,595, because a stored page is kept gzipped and served as it is, and
without it more bytes go out.

**Since 0.16 the per-request rows have slowed.** `/dynamic-ppr` on Node was
4,000 req/s at 257 ms of CPU per thousand requests, and is 2,300 at 747; the
page went from 81 kB in four files to 87 in nine. The first byte went the
other way, 11.5 ms to 6.0. The static rows did not slow. Two changes took
it, both on purpose. 0.19 gzips every response, which the load generator
asks for: about 4,200 to 3,450 req/s, with the HTML byte for byte the same.
0.30 puts the page's payload in the document, so a visit is one request where
it was two - the HTML doubled, and gzip has twice as much to do, about 3,250
to 2,400. Counted per visit, the second request included, 0.30 costs less
CPU than 0.29 did; this table times only the first.

**0.51 against 0.50**, same machine and method: the stored page went from
16,048 req/s to 19,595, and from 65 ms of CPU per thousand to 53 - its bytes
are reused before its Response is built (#584). The per-request rows are
within a few percent of 0.50's, `/dynamic-ppr` 2,365 to 2,258.

**Opting out of the build costs 10× on the page that could have been
stored.** With prerendering off the static page renders live at 1,900 req/s
and an 8 ms first byte, against 19,600 and 2.4 ms stored, and ships 87 kB of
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
