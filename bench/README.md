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
with `oha -z 10s -c 50` per page. **TTFB**
is when a visitor starts to see something and **whole** is when the last byte
arrives; a streamed page has a gap between the two, so the table has both.
**js kB** is every `<script>` and `modulepreload` the document names, fetched
and gzipped, summed: the transfer before the page can be interactive.

## Machine

Apple M1, 8 cores, macOS. Load generator on the same machine, over loopback.
Single process everywhere: `next start`, Nitro's node server, Bun. Node
24.24, Bun 1.5.0, Next 16.5.3, `@tanstack/react-start` 1.170.3,
`@rsc-kit/core` 0.76.0, React 19.3.1. Run on 2026-12-27. The numbers compare
shapes on one machine; they are not a claim about your hardware.

## Results

Three pages now: `/dynamic-ppr` is the per-request page written the way an
RSC framework wants it — only the greeting is inside a `<Suspense>`, so the
list lives in the stored shell and only the greeting is rendered per visitor.
Next 16 does the same with `cacheComponents: true` (and, with that on, refuses
the plain `/dynamic` for the same reason rsc-kit does, until it has a
`loading.tsx`). Start has no partial prerender, so its row is the same page
rendered whole per request.

Each number is the mean of two runs; `results.md` has both.

| server | page | req/s | TTFB p50 ms | TTFB p99 ms | whole p50 ms | html kB gz | js kB gz (files) | RSS idle MB | RSS peak MB | CPU ms / 1k req |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Next 16 (next start, Node) | `/static` | 3,815 | 9.2 | 23.5 | 12.0 | 3.1 | 173.1 (6) | 294 | 440 | 497 |
| Next 16 (next start, Node) | `/dynamic` | 669 | 10.3 | 36.8 | 69.5 | 3.6 | 173.1 (6) | 294 | 489 | 2257 |
| Next 16 (next start, Node) | `/dynamic-ppr` | 895 | 14.0 | 33.4 | 54.6 | 3.7 | 173.1 (6) | 294 | 531 | 1788 |
| TanStack Start (Nitro, Node) | `/static` | 6,150 | 7.1 | 16.5 | 7.1 | 1.6 | 110.3 (3) | 99 | 335 | 212 |
| TanStack Start (Nitro, Node) | `/dynamic` | 5,757 | 7.4 | 24.2 | 7.4 | 1.7 | 110.4 (3) | 99 | 318 | 208 |
| TanStack Start (Nitro, Node) | `/dynamic-ppr` | 5,895 | 7.3 | 21.2 | 7.4 | 1.7 | 110.4 (3) | 99 | 308 | 204 |
| rsc-kit (Nitro, Node) | `/static` | 23,817 | 1.9 | 4.7 | 1.9 | 0.8 | 0.0 (0) | 95 | 209 | 43 |
| rsc-kit (Nitro, Node) | `/dynamic` | 2,017 | 15.0 | 27.8 | 23.2 | 3.8 | 87.9 (10) | 95 | 332 | 786 |
| rsc-kit (Nitro, Node) | `/dynamic-ppr` | 2,480 | 12.2 | 32.8 | 18.9 | 3.8 | 87.7 (9) | 95 | 344 | 626 |
| rsc-kit, gzip off (Node) | `/static` | 17,935 | 2.4 | 8.5 | 2.4 | 0.8 | 0.0 (0) | 93 | 197 | 55 |
| rsc-kit, gzip off (Node) | `/dynamic` | 2,198 | 9.9 | 43.1 | 19.8 | 3.8 | 87.9 (10) | 93 | 265 | 511 |
| rsc-kit, gzip off (Node) | `/dynamic-ppr` | 2,953 | 7.6 | 29.4 | 15.1 | 3.8 | 87.7 (9) | 93 | 303 | 359 |
| rsc-kit (Nitro, Bun) | `/static` | 38,494 | 1.2 | 2.8 | 1.2 | 0.8 | 0.0 (0) | 97 | 116 | 27 |
| rsc-kit (Nitro, Bun) | `/dynamic` | 3,006 | 15.2 | 39.6 | 15.5 | 3.8 | 87.9 (10) | 97 | 160 | 488 |
| rsc-kit (Nitro, Bun) | `/dynamic-ppr` | 3,558 | 11.7 | 33.5 | 12.1 | 3.8 | 87.7 (9) | 97 | 155 | 405 |
| rsc-kit, prerender off (Node) | `/static` | 2,009 | 18.9 | 36.5 | 22.6 | 3.2 | 87.7 (9) | 117 | 352 | 779 |
| rsc-kit, prerender off (Node) | `/dynamic` | 1,809 | 19.6 | 67.8 | 24.4 | 3.3 | 87.9 (10) | 117 | 356 | 803 |
| rsc-kit, prerender off (Node) | `/dynamic-ppr` | 1,782 | 20.3 | 58.9 | 24.4 | 3.3 | 87.7 (9) | 117 | 330 | 809 |

**RSS** is the resident memory of the server's whole process tree (`next
start` forks a worker), idle after the warm-up and at its peak during the
ten seconds. **CPU ms / 1k req** is CPU time the tree consumed during the
run divided by requests served — what a request costs, with throughput
divided out.

## What it says

**The page nothing on which is per visitor is where rsc-kit wins.** On the
same Node: 23,800 req/s to Start's 6,200 and Next's 3,800, the whole page in
1.9 ms to 7.1 and 12.0, and **no JavaScript** against 110 kB and 173 kB. On
Bun it is 38,500 req/s.

**On a page rendered per visitor, Start is ahead.** 5,900 req/s to rsc-kit's
2,500 on `/dynamic-ppr`, and the whole page in 7.4 ms to 18.9 - one SSR pass
where an RSC framework makes two, flight and then HTML. rsc-kit sends less
JavaScript, 88 kB to 110.

**Against Next on those pages, rsc-kit serves about three times the
requests** - 2,480 to 895 on `/dynamic-ppr`, 2,017 to 669 on `/dynamic` - for
a third of the CPU and half the JavaScript, and the whole page arrives in
about a third of the time: 18.9 ms to 54.6, and 23.2 to 69.5.

**Next's first byte is sooner on `/dynamic`**, 10.3 ms to 15.0, and later on
`/dynamic-ppr`, 14.0 to 12.2. rsc-kit compresses the chunks that are ready
together as one instead of flushing each, which holds the first byte back
under load and brings the last one forward.

Idle, rsc-kit is a 95 MB process; Next is 294 before it has served a request.

Start sends its pages uncompressed whatever the client asks; Next and
rsc-kit gzip theirs. The `gzip off` row is rsc-kit measured the way Start is
served, without `Accept-Encoding`: 2,953 req/s on `/dynamic-ppr` at 359 ms of
CPU per thousand, against 626 with gzip. The static row goes the other way,
17,935 against 23,817, because a stored page is kept gzipped and served as it
is, and without it more bytes go out.

**0.76 against 0.71**, same machine, three days apart: little changed on
Node. `/static` is level, `/dynamic-ppr` is 2,480 req/s to 2,684, and the
per-visitor page carries 1.6 kB more JavaScript. On Bun `/static` went from
33,226 to 38,494. The two runs here differ from each other by up to 20%, so
read a gap that size as noise.

**Opting out of the build costs 12x on the page that could have been
stored.** With prerendering off the static page renders live at 2,000 req/s
and arrives whole in 22.6 ms, against 23,800 and 1.9 ms stored, and ships
88 kB of runtime it did not need. That is why there is no public switch for
it, and `connection()` - one page, one declaration - is the way to opt a page
out.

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
