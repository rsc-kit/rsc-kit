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
24.24, Bun 1.5.0, Next 16.5.3, `@tanstack/react-start` 1.170.3,
`@rsc-kit/core` 0.71.0, React 19.3.1. Run on 2026-12-24. The numbers compare
shapes on one machine; they are not a claim about your hardware.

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
| Next 16 (next start, Node) | `/static` | 4,162 | 8.6 | 14.3 | 3.1 | 173.1 (6) | 303 | 474 | 458 |
| Next 16 (next start, Node) | `/dynamic` | 767 | 9.8 | 19.7 | 3.6 | 173.1 (6) | 303 | 566 | 2055 |
| Next 16 (next start, Node) | `/dynamic-ppr` | 902 | 13.7 | 31.4 | 3.7 | 173.1 (6) | 303 | 576 | 1786 |
| TanStack Start (Nitro, Node) | `/static` | 6,215 | 7.0 | 16.5 | 1.6 | 110.3 (3) | 99 | 333 | 209 |
| TanStack Start (Nitro, Node) | `/dynamic` | 6,138 | 7.2 | 16.9 | 1.7 | 110.4 (3) | 99 | 333 | 201 |
| TanStack Start (Nitro, Node) | `/dynamic-ppr` | 6,161 | 7.2 | 16.7 | 1.7 | 110.4 (3) | 99 | 333 | 199 |
| rsc-kit (Nitro, Node) | `/static` | 23,814 | 1.9 | 4.0 | 0.8 | 0.0 (0) | 94 | 221 | 43 |
| rsc-kit (Nitro, Node) | `/dynamic` | 2,072 | 14.2 | 27.0 | 3.6 | 86.2 (10) | 94 | 318 | 742 |
| rsc-kit (Nitro, Node) | `/dynamic-ppr` | 2,684 | 11.6 | 17.9 | 3.6 | 86.1 (9) | 94 | 320 | 562 |
| rsc-kit, gzip off (Node) | `/static` | 19,586 | 2.4 | 4.9 | 0.8 | 0.0 (0) | 95 | 223 | 52 |
| rsc-kit, gzip off (Node) | `/dynamic` | 2,318 | 9.6 | 38.0 | 3.6 | 86.2 (10) | 95 | 301 | 483 |
| rsc-kit, gzip off (Node) | `/dynamic-ppr` | 2,996 | 7.3 | 28.7 | 3.6 | 86.1 (9) | 95 | 303 | 350 |
| rsc-kit (Nitro, Bun) | `/static` | 33,226 | 1.3 | 3.1 | 0.8 | 0.0 (0) | 101 | 115 | 30 |
| rsc-kit (Nitro, Bun) | `/dynamic` | 3,284 | 14.1 | 30.5 | 3.6 | 86.2 (10) | 101 | 175 | 446 |
| rsc-kit (Nitro, Bun) | `/dynamic-ppr` | 3,695 | 11.3 | 32.3 | 3.6 | 86.1 (9) | 101 | 178 | 387 |
| rsc-kit, prerender off (Node) | `/static` | 2,020 | 18.8 | 39.2 | 2.9 | 86.1 (9) | 116 | 386 | 759 |
| rsc-kit, prerender off (Node) | `/dynamic` | 2,013 | 19.4 | 38.3 | 3.1 | 86.2 (10) | 116 | 388 | 734 |
| rsc-kit, prerender off (Node) | `/dynamic-ppr` | 2,032 | 19.0 | 38.1 | 3.0 | 86.1 (9) | 116 | 388 | 709 |

**RSS** is the resident memory of the server's whole process tree (`next
start` forks a worker), idle after the warm-up and at its peak during the
ten seconds. **CPU ms / 1k req** is CPU time the tree consumed during the
run divided by requests served — what a request costs, with throughput
divided out.

## What it says

**The page nothing on which is per visitor is where rsc-kit wins.** On the
same Node: 23,800 req/s to Start's 6,200 and Next's 4,200, a first byte of
1.9 ms to 7.0 and 8.6, and **no JavaScript** against 110 kB and 173 kB. On
Bun it is 33,200 req/s.

**On a page rendered per visitor, Start is ahead.** 6,200 req/s to rsc-kit's
2,700 on `/dynamic-ppr` - one SSR pass where an RSC framework makes two,
flight and then HTML - and the sooner first byte, 7.2 ms to 11.6. rsc-kit
sends less JavaScript, 86 kB to 110.

**Against Next on those pages, rsc-kit serves about three times the
requests** - 2,684 to 902 on `/dynamic-ppr`, 2,072 to 767 on `/dynamic` - for
a third of the CPU and half the JavaScript. The first byte is mixed: sooner
on `/dynamic-ppr`, 11.6 ms to 13.7, and later on `/dynamic`, 14.2 to 9.8.
Idle, rsc-kit is a 94 MB process; Next is 303 before it has served a request.

Start sends its pages uncompressed whatever the client asks; Next and
rsc-kit gzip theirs. The `gzip off` row is rsc-kit measured the way Start is
served, without `Accept-Encoding`: 2,996 req/s on `/dynamic-ppr` at 350 ms of
CPU per thousand, against 562 with gzip. The static row goes the other way,
19,586 against 23,814, because a stored page is kept gzipped and served as it
is, and without it more bytes go out.

**0.71 against 0.51**, same machine, newer React and Node: `/static` went from 19,595
req/s to 23,814, `/dynamic-ppr` from 2,258 to 2,684 with CPU per thousand
down from 747 ms to 562, and the per-request page is 1 kB of JavaScript
lighter.

**Its first byte under this load went the other way, 6.0 ms to 11.6.** Chunks
that are ready together are now compressed as one, not flushed one by one,
which waits a turn of the event loop. With fifty connections always waiting,
a turn is long. One request at a time, `/dynamic-ppr` answers its first byte
in 0.7 ms on both versions, and at 50 connections the whole page arrives
sooner on 0.71: 20 ms to 24.

**Opting out of the build costs 12x on the page that could have been
stored.** With prerendering off the static page renders live at 2,000 req/s
and a 19 ms first byte, against 23,800 and 1.9 ms stored, and ships 86 kB of
runtime it did not need. That is why there is no public switch for it, and
`connection()` - one page, one declaration - is the way to opt a page out.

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
