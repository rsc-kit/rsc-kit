# The rsc-kit protocol

What a host has to do to drive the RSC engine, stated once so a second
implementation does not have to be read out of the first.

The engine renders React Server Components: it owns the route composition, the
Flight and HTML streams, actions, metadata and revalidation. A **host** owns
routing, request handling and whatever the application's data lives behind. The
two meet at the contract below.

There are two ways to be a host, and which one you are is decided by a single
question: **can your runtime execute JavaScript?**

| | in-process | out-of-process |
|---|---|---|
| host language | JavaScript | anything |
| how it calls the engine | imports it | a Unix socket |
| what it implements | [Part 1](#part-1-the-engine-contract) | Parts [1](#part-1-the-engine-contract) and [2](#part-2-the-socket-protocol) |
| reference | `tests/js/workerProtocol.test.ts`, the Hono spike | `src/RuntimeBridge.php` |

A JS host — Hono, Elysia, a Bun server — imports the built engine and calls it
directly. Everything in Part 2 exists only because PHP cannot run JavaScript;
skip it entirely if you can.

---

## Part 1: the engine contract

The build emits a server bundle whose exports are the whole surface. A host
imports it and calls these.

### Rendering

```ts
handleRscHtmlStream(component, props, layouts, loadings, parallelSlots,
                    slotOverrides, nonce?, pageKey?, bootstrap?)
  → { htmlStream, rscPayloadPromise, clientChunks }
```

A full page: HTML for a first visit, including the script tag that boots the
client. `bootstrap: false` omits that script, which is how a route ships no
JavaScript at all.

```ts
handleRscStream(component, props, layouts, loadings, parallelSlots,
                slotOverrides, from?, pageKey?)
  → { stream, clientChunks, segmentDepth }
```

A Flight payload, for hydration and for navigation. `from` says how many
layouts the browser already has mounted; the engine decides what is actually
safe to skip and reports it back as `segmentDepth`. **Do not assume the two
match** — an interceptor targeting an outer layout widens the render, because
an override can never reach a layout the client is keeping.

```ts
handleRscPayload(...)       → { rscPayload }    // the same, as a string
handleRscPprShell(...)      → { shellHtml, timedOut, usedDynamicApis, error? }
resolveMetadata(component, props, layouts) → Record<string, unknown> | null
```

Metadata resolves against the **whole** layout chain even when the render is
partial: a title template lives on an outer layout, and a partial render still
has to produce the title the whole document would have.

### Actions

```ts
handleAction(actionId, body, contentType?, page?, takeRevalidated?)
  → { stream }
```

`body` is `string | Uint8Array | FormData`. Bytes are the normal case; multipart
decodes to `FormData`, anything else to text.

`page` describes the page the action was invoked from — `{ component, props,
layouts, loadings, parallelSlots }` — and `takeRevalidated()` returns the names
the application marked stale while the action ran. Supply both and the answer
carries the re-rendered parts with it:

```jsonc
{ "__rscRevalidated": { "orders": <tree> }, "result": <the action's own value> }
```

Marked nothing, or no `page`: the result is serialized alone, exactly as it
would have been. **The envelope is marked, not shape-matched** — an action
whose own result is an object with a `result` key must not be mistaken for one.

### Revalidation

```ts
handleRscRevalidate(target, page) → { rscPayload }
```

One named region, rendered without the page around it. Three kinds of target:

- `all` — the whole document, layouts included
- `page` — everything below the layouts, which stay as they are
- a **section** or **slot** name — one region

A section is the light form: `export default section('orders', Component)`. A
slot is a parallel route. Sections resolve first. **What comes back is the
component, not the wrapper** — the client replaces what is inside the boundary,
so returning the wrapper would nest a new boundary inside the old one on every
refresh.

### Calling back into the host

```ts
installHostFn(async (name: string, ...args: unknown[]) => unknown)
  → () => void   // uninstall
```

This is the whole of it for a JS host:

```ts
engine.installHostFn(async (fn, ...args) => {
  if (fn === 'Ledger.orders') return db.orders.all()
  return null
})
```

A server component writes `await rpc('Ledger.orders')`. The global's name is the
host's choice (`rsc.host_global`, `RSC_HOST_GLOBAL`), and it must match what the
build was told, or every call is to a function that does not exist.

---

## Part 2: host calls

A server component calling `rpc()` needs the host mid-render. It reaches it
over an ordinary POST.

There was a socket protocol here — length-prefixed JSON over two unix
sockets, with a second channel so a render could call back while PHP pumped
the first. It is gone, and the reasons are worth keeping:

Writing a host for it cost about 3,500 lines, against roughly 400 for this.
That ratio, not performance, is what decides whether a framework ever gets a
second host. Measured on one machine, 2,000 sequential calls: the frame
protocol ran at p50 21µs, HTTP over a unix socket at 30µs, HTTP over loopback
TCP at 47µs. Most of the difference is TCP, not HTTP, and 9µs a call is not
a reason to own a wire format.

It also could not cross a machine. HTTP can, so a renderer may live in
another container — and where it does not, the endpoint can listen on a unix
socket, which HTTP runs over unchanged and which opens no port at all.

### The shape of a call

One endpoint is the whole of what a backend implements.

```jsonc
renderer → POST <endpoint>
           x-rsc-host-secret: <shared secret>
           cookie: <the render request's own>
           { "function": "Orders.recent", "args": [5] }

host     → { "result": … }                       // 200
         → { "result": …, "revalidate": ["orders"] }
         → { "error": "orders table is missing" } // any status
```

Calls issued in one tick of a render travel together, `{ "calls": [...] }`,
at most 50 to a batch, answered as NDJSON lines or one `{ "replies": [...] }`.
Taking batches is part of the protocol: any other answer fails every call in
the batch, and none is re-sent. The backend guide (`docs/.../hosts/your-own-backend.mdx`) is the full
contract for a backend: every field, every status, batches, guards and
`__rsc.changed`.

`httpHostCalls` in `@rsc-kit/core/adapter/host-calls` is the renderer's side.
[`github.com/rsc-kit/go`](https://github.com/rsc-kit/go) is a backend's, and `rsc-kit/laravel` another's.

Three things this has to get right, and each fails quietly:

**The secret is not optional.** The endpoint runs functions by name with none
of the app's routing in front of it — Part 3b's line about client input never
deciding what RUNS applies here most sharply. Both sides refuse to be
configured without one.

**The render request's cookie is forwarded, and nothing else.** That is what
makes a host call run as the person browsing rather than as nobody. Forwarding
the rest is wrong in a way that looks fine: `content-length` and `content-type`
describe the POST, not the page request.

**The visitor's address rides beside it, as `x-rsc-client-ip`.** The POST
arrives from the renderer, so the connection's address is the same for every
visitor and a throttle keyed on it has one bucket. The renderer sends the peer
it accepted the page request from - or, under `RSC_TRUST_FORWARDED=N`, the
`X-Forwarded-For` hop the outermost of N trusted proxies appended, counted
from the right - and a host believes it only after the secret matches.

**Guards are asked about a page, not the call.** `__rsc.middleware` takes the
names and then `{ url, params }`: the url the visitor asked for (public host
and scheme when forwarded, `null` in a build) and the values the route's own
segments bound - never the query, which a link's author controls. A host runs
its guards as if that were the request, so a signature, a bound model and a
per-visitor limit mean what they do on the host's own routes. The engine asks
once per request, however many times the page is reached during it.

**An action's calls say which page it was posted from, as `x-rsc-page`.**
The header is JSON, `{ url, params }`, in the same shape as the second
argument of `__rsc.middleware`, with non-ASCII escaped. It's on every call the
action makes, and on none made by the render after it. A host that guards an
action runs those guards against a request for that page, so `signed` checks
the link the form was on. The url comes from the caller, like the url of any
POST: a host may trust a signature in it, and may bind the record a param
names, but the action's own guards authorize that record - the page's guards
never run for an action. A host that ignores the header guards against the
call itself, as before.

**A render's calls share one id, as `x-rsc-render`.** Every call made while
the engine answers one request - the guards, then each read - carries the same
opaque id, and the next request a new one. An action's own calls carry
`x-rsc-page` instead and no render id: an action is a request of its own. A
host whose one-time state lasts a request, such as Laravel's session flash,
keeps it for every call with the same id, so the read that shows a message
finds what the guards' call would otherwise have spent. Calls are batched only
within one render, never across two. A host with no such state ignores it.

**A prefetch says so, as `x-rsc-prefetch: 1`.** The client fetches a page
before the visitor opens it - its link came into view, or was hovered - and
every call that render makes carries the header. The answer must be the one a
visit would get; what a host must not do is change anything about the visitor.
Their session stays as it was found: no url remembered for after sign-in, no
flash spent. A cookie a call sets anyway is dropped by the renderer. A guard on
a settings link, run just after logout, otherwise stored it as where the
visitor was going, and the next sign-in landed there instead of on the
dashboard. The header narrows what a call may change, never what runs: guards
run on a prefetch as on a visit, and a client that sends it on a real
navigation only keeps its own session from moving.

**Draft mode says so, as `x-rsc-draft: 1`.** An editor turned draft mode on
(`@rsc-kit/core/draft`) and the renderer checked their signed `rsc-draft`
cookie before sending it; a header the browser sent is never forwarded. A
host may answer with what is not published yet - a draft post, a scheduled
price - and the renderer keeps none of it: the render is not stored, not kept
for `revalidate`, not cached by `cache()`, and goes out `private, no-store`.
Absent otherwise, including on a page rendered as nobody. The conformance case
is `Conformance.drafting` (Laravel: `$request->draft()`; Go:
`rsckit.Drafting(ctx)`).

**Every action has a standing, in the manifest.** `rsc-host.json` lists each
action target under `standings` as `"guarded"` or `"public"`, and the build
refuses a manifest that leaves one out: an action nobody declared is an
endpoint nobody decided about. Guarded means a guard runs before the body -
Laravel's `#[Authorize]`/`#[Middleware]` or a guard class, Go's
`rsckit.Guarded(...)`; public means anyone may call it and someone said so -
`#[PublicAction]`, `rsckit.Public`.

**A probe runs the guards and nothing else.** `{ "function", "args": [],
"probe": true }` asks whether the guards let this caller through, with the
call's headers as they are - `createTestApp().anonymous()` sends one with no
cookie to list the guarded actions that let a stranger in. The host runs the
action's guards and stops: no validation, no binding, no body. A pass is
`200 { "probe": "passed" }`; a refusal is what the guard would have answered
on a real call - 401, 403, a 200 with `redirect`, or an `abort()` with
`refusalStatus`. Anything else, a 422 included, is the probe failing, and a
probe that ran the body is the one wrong answer that looks right.

**Outside a render there is no cookie, and that is not an error.** A build-time
render has no visitor and must not acquire one.

### Refusing the input

A host that will not accept what it was given answers with fields, not with a
failure:

```jsonc
host → 422 { "validationErrors": { "name": ["The name field is required."] } }
```

**One shape, everywhere.** Field name to an array of messages. It is what
Laravel's `$e->errors()` already produces, and what a Standard Schema result is
converted into by `issuesToErrors`. A nested field is dot-joined — `address.city` — and a message
about the form rather than any one field goes under the empty string, which is
where a form component looks for it.

Standard Schema's own result shape is deliberately **not** the wire format. It
is a schema-library interop spec: its `path` is
`ReadonlyArray<PropertyKey | { key: PropertyKey }>`, and `PropertyKey` includes
`symbol`, which has no JSON representation. The engine already converts issues
into the record above, so adopting them here would add a conversion rather than
remove one, and buy nothing at the form — v1 issues carry a message and a path,
no stable machine-readable code.

Three things this has to get right:

**A refusal is not a failure.** They are different answers to different
questions: one is the ordinary result of a form filled in wrongly, the other is
a 500 no visitor should be able to cause. They travel in separate fields so
neither side has to parse a message to tell them apart. `validationErrors` is
read before `error`, so a host that sends both is understood as refusing.

**It is thrown, then returned.** The transport raises it so the handler stops
where it is; `createActionClient` catches it and RETURNS `{ validationErrors }`.
That last step is not stylistic — React serialises a rejected server action
opaquely and production keeps only a digest, so a validation error that stays
thrown reaches the browser as "an error occurred" with every field it named
gone.

**A refusal can carry data.** A reply with `refusalData` beside `error` is a
deliberate refusal the page can act on — the records blocking a delete. The
engine raises it as the action client's own refusal (`refuse()`): `error` is
the message shown to the visitor, never replaced by a generic one, and the data
reaches the page as `result.refusal` once the action's `.refusal(schema)` has
checked it. `refusalStatus` says the status, 409 when absent.

**A status is what makes it a refusal.** With or without `refusalData`, a reply
whose `error` comes with a `refusalStatus` is raised as that refusal: an
action shows `error` as written, a page answers the status, and a read from the
browser rejects with both. Only a reply with no `refusalStatus` is a failure,
whose message `onError` replaces. A 404 is the engine's `notFound()`, and in an
action it is `error` again — there is no not-found page to show there.

**It is identified by a mark, not by `instanceof`.** An app's actions are
bundled separately from the engine, so each has its own copy of the class.
`instanceof` compares identity across that seam and is simply false — the
refusal is then reported as a server error and the form shows "Something went
wrong" instead of naming the fields. `Symbol.for('@rsc-kit/core.action-validation')`
is the mark; `isActionValidationError` reads it.

---

## Part 3: the HTTP protocol

Between the browser and the host. The engine never sees these.

| header | direction | meaning |
|---|---|---|
| `X-RSC` | → | send the Flight payload, not the page |
| `X-RSC-Version` | ↔ | the build; a mismatch mid-session answers 409 |
| `X-RSC-Segments` | → | the layout chain the client has mounted, outermost first |
| `X-RSC-Segment-Depth` | ← | the boundary this payload replaces; `0` is a whole document |
| `X-RSC-Layouts` | ← | the chain to send back next time |
| `X-RSC-Action` | → | the server reference being invoked |
| `X-RSC-Content-Type` | → | the body's real type, when the request is sent opaque |
| `X-RSC-Referer` | → | the page an action or interception came from |
| `X-RSC-Prefetch` | → | a prefetch, not a visit; left out of the `_rsc` key |
| `X-RSC-Intercept` | → | render this route into the named slot |
| `X-RSC-Revalidate` | → | render only this target |
| `X-RSC-Location` | ← | follow this instead |
| `X-RSC-Redirect` | ← | the render redirected; go here (204 on a navigation) |
| `X-RSC-Plain` | ← | the action is a plain `"use server"` function: its result is its value, not an `ActionResult` |

**A payload is asked for at its own url.** The client adds `?_rsc=<key>`, a
djb2 hash of every `X-RSC*` request header, lowercased and sorted
(`src/js/payloadKey.ts`). One url answers with a document or one of several
payloads, and a cache in front that keys on the url alone - Cloudflare ignores
`Vary` - would otherwise hand one to a request for the other. The host strips
`_rsc` before anything reads the url, so a page's search params never contain
it. `Vary` is still sent, for caches that honour it.

A failed action answers with **JSON or a redirect header, never a Flight
stream** — 422 with `{ message, errors }` for a refusal. Handing that to the
Flight decoder reports the decoder's confusion rather than what the server said.

**A redirect from a render is never a 3xx on a payload request.** `fetch`
follows one transparently, so the client receives the destination's HTML where
it expected a Flight payload and decodes it as one. A document gets the status
code; a navigation gets `204` and `X-RSC-Redirect`, and navigates itself.

**A redirect decided after the shell cannot use a header at all.** The status
line is spent. It travels instead in React's error digest, prefixed
`RSC_REDIRECT;<status>;<location>`, which the client's redirect boundary reads;
a document also receives a `location.replace` script appended to the stream, so
it does not have to hydrate first. Which window a redirect lands in is decided
by whether it was thrown above every Suspense boundary — a host must therefore
report a redirect on the **start frame** when it has one, and only then may it
write.

---

## Part 3b: the trust boundary

**Every header in the table above is written by the client, and none of them
can be verified.** The server cannot know what a browser really has mounted,
what page a request really came from, or which region it really wants. They are
claims, not facts.

The rule that follows: **a client-supplied header may narrow what is SENT. It
must never decide what is RUN.**

Three of them narrow a render, and each one was a way to skip server code
before the middleware mechanism existed:

| Header | Narrows | The abuse |
|---|---|---|
| `X-RSC-Segments` | how many layouts are rendered | name a layout you never received and it is not rendered — including whatever it was checking |
| `X-RSC-Revalidate` | to one region, with no layouts at all | ask for `page` and the entire chain above it is skipped |
| `X-RSC-Intercept` + `X-RSC-Referer` | to one slot, against a claimed page | choose which page the interceptor is composed against |

This is the shape of Next.js's CVE-2025-29927: a header the client controlled
decided whether middleware ran. Ours was reachable with one `curl` and returned
the guarded page's content with a 200.

**What a host must do.** A route's `middleware` — the `middleware.ts` files above it,
carried in the manifest, outermost first — must run before anything at or below
them renders, on every one of those paths, no matter how little of the chain was
asked for. A redirect or throw from one is the answer to the request.
`runGuards` in the engine is that; a host driving the engine another way owes
the same guarantee.

Middleware are deliberately outside the narrowing arithmetic. They are not layouts
and are never skipped, which is why a check belongs in one: a layout that
checks a session is usually a layout that also fetches chrome, and forcing it
to run charges every navigation for both.

**What a host must not assume.** Authorization in a layout protects a browser,
not an attacker. Route-level authorization belongs
in front of the handler, where every request passes through it regardless of
what it claims. A server action is a public endpoint: `POST /_rsc/action` with
an id and a JSON body invokes it, with no session and no referer needed.

**Bodies are untrusted too.** A non-multipart action body is the JSON model
`encodeReply` produced. Hand a malformed one straight to `decodeReply` and the
parse error surfaces inside a chunk nobody awaits: the promise never settles,
the request hangs, and the rejection escapes — fatal on Node, whose default is
to exit. Validate before decoding.

---

## Part 4: what a host has to get right

These are not API surface. They are the things that fail silently.

**`NODE_ENV` decides the React build at runtime, not at build time.** A host
that leaves it unset serves a development payload to a production client;
hydration fails, and the page renders perfectly and is inert. Nothing is
logged. Set it.

**Import the engine statically.** `await import(someVariable)` works when
interpreted and leaves the engine out of any bundle, so a compiled binary fails
at runtime against a path that no longer exists.

**Emit `stream-start` before the render, not after.** A blocking host flushes
its response headers on that frame. Emitting it afterwards holds the headers
behind the slowest call on the page — and waiting for it with a blocking read
deadlocks both sides, because the worker may itself be calling back.

**Drain the shell before releasing host calls.** A host call may run on the
thread pumping the socket, so nothing written during one reaches the browser.
Release after the first chunk and every Suspense fallback is stranded behind it.
Release after the whole shell has been drained.

**Serve the browser bundle.** The HTML references it by url; without it the page
renders and never hydrates.

**Prerendering must pass the real `loadings` and `parallelSlots`.** Passing
empty renders the page without its slots — whole apart from a missing region,
with nothing to say so.

**`params` and `searchParams` reach a page as promises, never as values.** The
build renders a parameterised route once, for the pattern rather than for any
url, and hands it params that never settle: the read suspends, the chrome
paints, and one stored shell serves every url the route matches. Spread the
values instead and the page renders to completion for an invented url — right
for nothing — which is why such a route could previously only be rendered per
request. A host that lists a route's urls passes the real ones, and that route
is stored whole.

---

## Conformance

`tests/js/workerProtocol.test.ts` drives a real worker over a real socket:
framing, the header/body split, every message type, every failure frame, and
both ordering invariants above. It is the executable half of this document —
each invariant has a test that fails when the behaviour is removed.

A new host is best checked against the same shape: render a page, hydrate it,
navigate without a reload, run an action, and take the worker away to see that
something is reported.

A backend runs `rsc-kit-conformance` (`src/conformance.ts`) against its
host-call endpoint. Declared actions are `Conformance.guardedAction` (guarded
by `Authorization: Bearer conformance`, counting its runs),
`Conformance.publicAction` and `Conformance.ranGuarded`: the suite checks
their standings in the manifest, that the guarded one runs for the session
and is refused 401 without one with its body not run, and that a probe of
each - with and without the session - passes or is refused without running a
body or validating its argument.
