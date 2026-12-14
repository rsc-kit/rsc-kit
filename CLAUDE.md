# rsc-kit

## Overview

React Server Components for any host. The engine renders; a backend answers the
questions only it can — the data, the session, whether a route may render — over
an ordinary POST.

- `packages/core/` — the engine: the Vite plugin, the host adapter, the client runtime
- `packages/create/` — the scaffolder, published as `create-rsc-kit`
- `examples/go-backend/` — the scaffold with a Go process behind it; the Go host itself is [`rsc-kit/go`](https://github.com/rsc-kit/go), and `packages/core/tests/fixtures/go-host` is the engine's test server on it
- `docs/` — the documentation at docs.rsc-kit.dev (Astro)
- `site/` — the landing page at rsc-kit.dev, built with the framework itself; a normal consumer of the published packages, with 301s for every old docs url

`@rsc-kit/core/host` takes a `Request` and returns a `Response`, so binding it
to a framework is one line and there is no per-framework module. A backend
implements one endpoint; `PROTOCOL.md` is the contract.

## Key Conventions

- Client components use `"use client"`, server actions `"use server"`
- Route middleware is declared in a colocated `route.ts`, in the host's own vocabulary
- The engine publishes compiled `dist/`, never TypeScript — see the section below

## Testing

`bun test` from `packages/core`, or `bun test tests/js/<file>` for one.

Two things the suite cannot be told twice. Only ONE `@vitejs/plugin-rsc` bundle
may be live in a process — client references live in a global registry keyed by
id, so a second bundle evicts the first one's components and the failure lands
in whichever file loses the race. Everything that needs a build therefore goes
through `tests/js/goHost.ts`. And `useForm` runs against a real React renderer
under happy-dom, which replaces `fetch`, `AbortController` and `Request`
process-wide; a test making a real request must ask for the runtime's own.

Add engine-behaviour tests here rather than to a backend's suite — a backend
mocks the render and cannot catch a rendering regression.

## What Agents Are Told Is Part of the Change

An app is written by an agent as often as by a person, and the agent reads what
we publish, not the source. Four places carry that, and only the first is read
from the code:

- `docs/` - the guides. The MCP server bundles them, so `read_guide` follows them.
- `packages/mcp/src/recipes.ts` - the `how_to` answers. **Hand-written copies**,
  and the ones that drift: a recipe once said `<Form>` worked without
  JavaScript before it did, the errors guide said a late `notFound()` "shows its
  fallback" for six releases while a person saw an error screen, and the testing
  recipe was wrong twice in a row.
- `packages/create/src/templates.ts` - the `AGENTS.md` and lint config a new
  project starts with.
- The Boost skill in `rsc-kit/laravel` (`resources/boost/skills/`) and the Go
  README, in their own repositories.

A change an app author can observe or has to act on - an export, a status, an
error's shape, a test setup, a lint rule - is **not done** until all that apply
are updated, and:

1. A line is added to `FACTS` in `packages/mcp/tests/coverage.test.ts`, naming
   what an agent must be told and the text that proves each place says it -
   **including `boost`, the text the Boost skill must contain**. A fact with no
   `boost` needle fails the suite unless it says why Laravel apps never meet it,
   so Boost cannot be forgotten, only decided.
2. **A Boost PR is opened in the same session as the engine PR**, with the same
   needle in the Boost repo's `tests/Unit/BoostSkillTest.php`, and held. The Go
   README, where it applies, the same way. They are **merged after the release
   that carries the change is live on npm**, since an agent will follow a skill
   to an import that does not exist yet.
3. A release is not finished when the packages are approved: it is finished when
   the held Boost PR is merged. After approving, run
   `RSC_BOOST=<path to SKILL.md> bun test coverage` from `packages/mcp`. It
   checks every `boost` needle against the real skill, and is the one place a
   skill that has drifted is caught, since it cannot run in CI between a merge
   and a release.
4. What a person sees is checked in a browser, not inferred from a status and a
   tag: the late-`notFound()` bug passed every test that read the response.

## Development Setup

- Engine: `/Users/ramonmalcolm/Herd/rsc-kit`
- Laravel backend: `/Users/ramonmalcolm/Herd/lara-bun`
- Integration app: `/Users/ramonmalcolm/Herd/larabun-docs` — the backend and the renderer run side by side, both reading `RSC_HOST_CALL_SECRET`
- After engine changes, rebuild (`bun run build`) before a consuming app sees them

## Critical Patterns

These are not API surface. They are the things that fail silently.

### A Redirect's Delivery Is Decided by Where It Was Thrown
`redirect()` has two ways to arrive and the caller chooses neither. Headers
flush before the render's slow work — that is the stream-start invariant — so a
redirect decided late has no status line left.

Above every Suspense boundary, React cannot finish the shell, so the promise the
host awaits before writing *rejects*: a document gets a real 3xx, a navigation
gets `204` + `X-RSC-Redirect`. Inside a boundary the shell is already out, and
the destination travels in React's error digest (`RSC_REDIRECT;<status>;<url>`)
for `RedirectBoundary` to perform, plus a `location.replace` script appended to
a document's stream so it need not hydrate first. Neither buffers a byte.

Three things this gets wrong if you touch it:

**Read the scope, never the caught error.** React catches what a component threw
and re-raises its own, whose message is stripped in production. Testing the
caught value for a redirect signal fails exactly where it matters — the answer
becomes a 500 with the destination sitting in a scope nobody read. The host and
the prerender probe both read `taken()`.

**A payload request must not get a 3xx.** `fetch` follows one transparently, so
the client receives the destination's HTML where it expected Flight and hands it
to the decoder, which reports its own confusion.

**The signal is identified by `Symbol.for`, not `instanceof`.** The app's
components are bundled separately from the engine, so each has its own copy of
the class and `instanceof` is simply false across that seam.

A related trap, not about redirects: everything from `return \`// GENERATED by
rscKit()` onward in `vite.ts` is a **template literal**. A helper added there
cannot use an import at the top of `vite.ts` — it compiles, bundles, and throws
at render time against a name that is not there. Add the import to the generated
entry's own header, beside `SegmentBoundary`.

### Activity Retention Rides on Partial Payloads, Not on the Root
`<Activity mode="hidden">` keeps a page mounted so returning to it restores its
client state — a half-typed form survives. There are two places it can happen,
and only one of them cares about `<html>`.

At the **root**, `ActivityRoot` needs a wrapper above the page, and React will
not hydrate a *document* container through one: the root child of a document
must be `<html>`, and wrapping it does not warn, it hangs the renderer
(verified on React 19.2.7). So `createViteRscApp` only wraps when the container
is an element - and since the generated entry always passes `document`,
`ActivityRouter.tsx` is an `import()` taken only on that branch, not part of
the runtime.

At a **segment boundary**, `SegmentBoundary` retains on its own — it sits below
the root layout, inside `<body>`, where retained siblings are ordinary elements
and nothing about `<html>` is at stake. So a document-rooted app *does* retain,
and the docs app (whose root layout owns `<html>`) is the proof: navigate away
from a half-typed form and it is still in the DOM behind `display: none`.

What actually decides it is whether the host answers **partially**. A response
at depth ≥ 1 goes to that boundary and everything above stays mounted; depth 0
replaces the root and unmounts whatever was retained behind it. A host that
always returns a whole document therefore has no retention at any depth — which
is what the Hono spike looked like before it read `X-RSC-Segments`, and it read
as an `<html>` problem when it was a protocol one.

### The Runtime Carries Only What the App Uses
Every page with an interactive component loads the client runtime
(`createViteRscApp` and what it imports), so a feature most apps do not have is
kept out of it, three ways. `scripts/runtime-size.mjs` measures the default
app's - no `offline`, no `subdomains`, not `output: 'export'` - and
`tests/js/runtimeContents.test.ts` says *which* code came back when the number
moves. Each way is undone by an edit that looks harmless and fails nothing:

**A define the bundler folds.** `rscKit()` defines `__RSC_OFFLINE__` and
`__RSC_SUBDOMAINS__` (`define` in `vite.ts`), and `updateStore.ts` and
`navigate.ts` test them where the code is - the worker's listeners,
`tellWorkerServerBuild`, `placed()`. The value has to be a literal that is
falsy: `false`, and `null` for no subdomains, never `[]` - an empty array is
truthy, so `typeof X == "object" && X` kept the whole of `placed()` in every
app with a site host. The test is written out at each use,
`typeof X == "undefined" || X`: Bun does not fold through a module-level
constant (rolldown does), the gate bundles with Bun, and a bundle with no
define at all - a test, another bundler - must read as *on*, which is what the
code did before there was a define. A bare `__RSC_OFFLINE__` is a
ReferenceError there.

**A module only its own entry imports.** Matching a url against the route
table (`matchRoute`, `layoutChain`, `sharedDepth`) is the host's job, and only
an export's client does it in the host's place. `navigate.ts` holds a setter
(`setStaticMatcher`), `staticRoutes.ts` holds the matching, and
`generateEntryBrowser` imports the second for `output: 'export'` alone,
statically and before `createViteRscApp(...)` runs, so there is nothing to
await. Import `routing.ts`'s matcher into `navigate.ts` again and it ships to
every app.

**An `import()` with its wait accounted for.** `ActivityRouter.tsx`, asked for
beside the boot payload when the container is an element; and
`imagePreload.ts`, asked for when the first prefetch's request goes out, so it
is there by the time the payload lands - one promise, so two prefetches in a
tick are one request and read in order. A lazy file that does not arrive is
treated as a chunk the deploy no longer serves (`recoverFromStaleAssets`) where
the page needs it, and ignored where it was only an optimisation.

Two things the real build showed that the gate could not, which is why a
saving is checked in an app's build (`e2e`: the gzipped `index-*.js`) and not
only there. Rolldown already drops `queryClient.ts`'s transport from an app
that never calls `fetchQuery` - `slot` is never assigned, so `claimRead` folds
to `null` - while Bun keeps it: the gate counts about 265 B no such app ships,
and splitting that module would move the gate and nothing else. And a bundler
keeps a module several chunks share in the entry's chunk only while the entry
imports it: when `ActivityRouter.tsx` left, `react/jsx-runtime` left with it
for a file of its own that every client component's chunk then imported - one
more request on every page. `createViteRscApp.ts` imports it for that reason
and no other.

### The Host Adapter Assumes No Platform, Not Just No Framework
`@rsc-kit/core/host` takes a `Request` and returns a `Response`, so binding it to
a framework is one line and there is no per-framework module — a `hono.ts`
existed briefly and earned nothing but two chances to go stale:

    app.all('*', async (c) => (await rsc(c.req.raw)) ?? c.notFound())   // Hono
    .all('*', async ({ request, status }) => (await rsc(request)) ?? status(404))  // Elysia
    Bun.serve({ fetch: async (req) => (await rsc(req)) ?? new Response('', { status: 404 }) })

Nothing under `host.ts`, `routing.ts`, `headers.ts` or `manifest.ts` imports
`node:` anything, and `tests/js/host.test.ts` fails if that changes. A Worker
has no filesystem, and a bundler that finds `node:fs` in the graph either fails
the build or ships a shim that returns nothing — which turns every asset into a
silent 404.

So `assets` and `prerendered` are functions the host supplies rather than
directories. `@rsc-kit/core/files` has the disk versions (`assetsFrom`,
`prerenderedFrom`); an edge host passes a KV or static-binding reader and never
loads that module.

`revalidate.ts` reaches for async context lazily: the platform's global first,
because that is where a Worker has it and where the engine puts it, then
`node:async_hooks`. There is deliberately no third branch. The engine bundle
imports `node:async_hooks` statically, so async context is a requirement of the
whole system rather than of that file — a runtime without it cannot load the
engine at all, and a fallback there would be code that can never run. One was
written and then removed on exactly that evidence.

Verified on a deployed Worker (`~/Herd/rsc-cf-spike`), not only locally: SSR,
hydration, a server action, partial navigation, interception with the page
beneath intact, closing it with no request, and assets from the platform's
binding. 167 KB gzipped, 21 ms cold start, 88 ms TTFB. The Worker was deleted
after testing; the spike redeploys with `wrangler deploy --config`. Two
settings are required and only one of them fails loudly.
`compatibility_flags = ["nodejs_compat"]`, because @vitejs/plugin-rsc emits a
static `node:async_hooks` import into both bundles — without it the Worker does
not load. And `[define]` for NODE_ENV rather than `[vars]`: wrangler
substitutes `process.env.NODE_ENV` at bundle time, so a var arrives too late
and the Worker serves a development payload to a production client. Every page
renders, nothing logs, nothing is interactive. The tell is React's debug rows
in the payload — `grep -c ':D{'` returns 0 on a production build.

`prerender` and `exportSite` take a `write` sink and a `read` source too, and
`@rsc-kit/core/files` holds every disk version — `assetsFrom`, `prerenderedFrom`,
`writeTo`, `copyAssets`. That is not load-bearing for portability: a build runs
where there is a filesystem, always. It is here because the read side was
already a function and the write side being a directory was an odd seam, and
because the export tests now run against a Map instead of temp directories that
outlive a failure.

Serving a frozen page comes *after* the branches for a named region and an
interception. A frozen page is a whole page, and both of those ask for
something smaller: answering a revalidate request with the document puts the
entire page inside the region, and answering an interception with it replaces
the page the modal was opening over. Both are silent.

### The Engine Ships Compiled, Because Node Refuses Source
`@rsc-kit/core` publishes `dist/` — JavaScript and `.d.ts` emitted by `tsc`
— not the TypeScript under `src/`. Node will not strip types for anything
inside `node_modules`, and no flag lifts it:

    node -e "import('@rsc-kit/core/host')"
    ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING

**The monorepo cannot show this.** `node_modules/@rsc-kit/core` is a
workspace symlink resolving *outside* `node_modules`, so type stripping applies
and everything works from source. Shipping source therefore looked fine for as
long as nobody installed the package — while running on Node was broken for
every real user, including a renderer launched by path straight out of
`node_modules`. `scripts/verify-package.sh` packs, installs and
imports on both runtimes; it is the only check that can see this.

Two consequences for anyone changing the build.

**`tsc`, not `bun build`.** `bun build --no-bundle` fails this package twice: it
leaves `.ts` specifiers in the output, pointing at files `dist/` does not have,
and it hoists the JSX runtime import above `"use client"` — a directive one line
down is an ignored string expression, so every client component silently becomes
a server one. `tsc` keeps the prologue first and emits one file per input, which
the plugin depends on.

**The engine's own module paths are written without an extension.** The plugin
injects absolute paths into the generated entry
(`join(packageDir, 'js/SegmentBoundary')`), and `packageDir` is `src/` in this
repo and `dist/` once published. Naming `.tsx` there builds from source and
fails after publish; Vite resolves either from an extensionless specifier.

### A Nonce Never Goes on What a Cache Shares
`rscKit({ contentSecurityPolicy })` allows each document's own inline code two
ways, chosen by whether the body is whole before the headers leave (`csp.ts`):
a stored page, a kept page and a shell get the **hashes** of their inline
scripts and styles; anything rendered for the request (a page, a shell's
resumed holes, the 404) gets a **nonce**, new per response. `answer()` decides
the nonce before `route()` - none when `caching && !caching.refused`, because a
kept copy would hand everyone the same nonce, and `finishCacheable` refuses to
share a response whose policy has one. The kept page is hashed from the body
`finishCacheable` read (`keptBodyOf`, since a 304 has none), before
`pages.keep`, so the header is kept with it.

What made this possible is that the payload is not code: it streams as
`<script type="application/json" data-rsc>` blocks that no policy judges, read
by `READ_BLOCKS` in the boot script. As `self.__rsc_f.push(...)` scripts they
held the visitor's data, no hash could know them, and every PPR page broke
under an enforced policy. Do not put payload, or anything else per-visitor,
back into an executable script. Stable React 19.3 ignores
`unstable_externalRuntimeSrc`, so its `$RC` calls stay inline: that, and only
that, is what the nonce is for. An edge mints its own for a shell: under a
policy `edge.json` lists shells as `nonceShells`, the page endpoint answers
one only to `Edge-Accept: nonce` with `{edge-nonce}` in its policy, and the
resume renders the holes with the `Edge-Nonce` the edge sends - or answers 400
without one, since holes rendered with no nonce would be refused in the
browser anyway. The details are pinned with Homeport (cloud#691): the
placeholder is always the literal `{edge-nonce}` and only ever in the policy
headers; a nonce is 22-128 base64/base64url characters; and the 400 comes
after the shell is found and before the page's middleware runs, so a resume
for a path with no shell is a 404 with or without a nonce, and a 400 is
always the edge's bug. `shells` stays empty, so an edge that predates this reads
nothing it would serve wrongly.

`vite dev` sends the policy too (`devContentSecurityPolicy`): the same one,
plus `'unsafe-eval'` - React's development build evaluates code for owner
stacks and says so when it cannot - and the local dev server in
`connect-src`, where Vite's HMR client goes when a backend in front serves
the page. Every dev page renders per request, so every one gets a
nonce. Vite's client gives the styles it injects (a CSS update, the error
overlay) the nonce of a `<meta property="csp-nonce">`, which the boot script
writes from its own (`DEV_NONCE_META`) before the client loads. `devServer`
is set in the `config` hook, not only `configResolved`: the entries are
written there, and the 404's policy is baked into them. e2e's `csp.spec.ts`
drives the e2e app under `vite dev` (port 4620) through a CSS update and the
overlay.

### Typed Routes Are One Generated Union, and `export {}` Carries Them

The build writes `rsc-routes.d.ts` beside the app's source with the routes it
just walked, and `@rsc-kit/core/routes` derives everything from that union —
`Href` for `Link`/`visit`/`prefetch`/`Form`. So the generated file stays one
union and all the logic lives in core.

**There is deliberately no `route()` builder.** A template literal is checked
the same way — `` `/posts/${slug}` `` compiles, `` `/postz/${slug}` `` does not,
and only `+` concatenation degrades to `string` — so a builder would wrap what
the language already does. One was written and removed on that evidence.
Encoding a value that is not url-safe is `encodeURIComponent` in the template,
which still type-checks; the hazard it addresses is real
(`` `/posts/${'a / b?c'}` `` compiles and means three segments plus a query)
but it is not a reason for a second way to write a url.

**Env vars are Vite's, not ours.** `strictImportMetaEnv` + an
`ImportMetaEnv` declaration is the whole feature and the app writes it once;
generating it would add a file the app cannot control. One trap, verified on
Vite 8 with `@types/bun` 1.4: Bun's types declare their own `ImportMetaEnv`
with an index signature, interfaces merge, and the index signature Vite's
opt-in removes comes straight back — so a typo compiles as `any` while
everything looks configured. Declaring keys still buys autocomplete and
`string` over `string | undefined`.

**The check file needs its own tsconfig.** `routeTypes.check.ts` registers a
route union, and a module augmentation applies to every file in its program —
left in the main one it checks the whole repo against five fixture routes, and
the errors land in unrelated files.

**`export {}` in that file is load-bearing.** In a file with no import or
export, `declare module '@rsc-kit/core/routes'` is an *ambient module
declaration* that replaces the real module rather than augmenting it: `Href`
and `route` vanish from it and the error says only "has no exported member",
which reads like a broken build rather than a shadowed module.

An app that never runs the generator registers nothing, `RoutePattern` stays
`string`, and every url-taking api is exactly as permissive as before — which
is why this ships with no flag. Two limits are real and neither is fixable:
a dynamic segment widens to `${string}`, so `/posts/a/b` type-checks against
`/posts/[slug]`; and a link *list* widens to `string` unless declared with
`satisfies { href: Href }[]`.

`redirect()` is deliberately left as `string`. Its destination is usually
computed — read from a cookie, handed over by middleware — and typing it would
make the common case a cast.

### Server Actions Are Not Sequenced, and Ordering Them Would Be Wrong

Next runs one server action at a time per client; nothing here does. The client
posts an ordinary `fetch`, and the renderer answers each on its own connection
rather than queueing them. `overlapping()` in the fixture counts its own
concurrent entries and the action tests assert it saw two — timing
alone cannot tell a pool from a queue on a loaded machine.

The cost is real and lives in `applyRevalidated`: two actions revalidating the
same target leave whichever response *arrived* last on screen. Do not "fix"
this with client-side sequence numbers. Send order is not commit order — a slow
first action can commit after a fast second one, and its tree is then the newer
state, so rejecting it as stale shows older data. Only the server knows which
write won.

### Every Action Is Declared, and an Undeclared One Is Unknown

Each export of a `"use server"` module is a public endpoint, so each one says
who may call it: `guarded` (a client with `.use()`) or `public` (`.public()`),
read from marks on the function (`actionStanding` in `action.ts`), never from
source text. A backend's stub stands as `rsc-host.json`'s `standings` say. The
build fails on anything else; the runtime answers it exactly as an unknown id
(404), so a bundle that got past the build leaks nothing about which ids are
real. Design: `design/declared-actions.md`.

Two ways to break this silently. A new engine-owned action needs
`ENGINE_MARK`, or every app's build fails on it. And a handler only receives
what a schema checked - `.input()`, `.args()` - so a new way into an action
(a new endpoint, a no-JS path) must go through `split()` in `action.ts`, not
call the handler with raw arguments: that is how a bound id reaches a body
unchecked. A probe (`PROBE_MARK`) runs middleware only; `args` and `input`
are undefined there, and a body that runs on a probe writes for a stranger.

### The Build Stamps Its Own Mode, So No Script Has To

Vite substitutes `process.env.NODE_ENV` in a **client** build and leaves it
alone in the server ones, because server code runs where `process.env` is real.
Reasonable in general and wrong here: React picks its build from that
expression when its module is first evaluated, so leaving it to the runtime
made every server carry a value it must not get wrong — and a production bundle
started without one renders every page perfectly and hydrates none of them.

`rscKit()` therefore returns a `define` for it. The rsc and ssr bundles go
from ten occurrences to zero, and a server started with `NODE_ENV` unset is
production because it was *built* that way. Do not put it back in a package.json
script: that is a second source of truth, and the one that can disagree with the
build.

The two builds are genuinely different, which is worth knowing before assuming
a mode flag did nothing — production is 190 KB with minified error codes,
development is 408 KB with full messages.

### The Plugin Comes From the App, Not From Here

`rscKit()` resolves `@vitejs/plugin-rsc` against the project root and
imports it at call time, rather than using this package's own static import.
Vite allows a promise inside a plugins array and flattens it in place, so the
factory stays one entry in the app's config.

The reason is `isRunnableDevEnvironment`, an instanceof check plugin-rsc runs
against its own copy of Vite. Two copies — this package's and the app's — make
a perfectly runnable environment report false, and the error names the
environment (`[vite-rsc] environment 'ssr' is not runnable`) rather than the
duplication.

That layout is not hypothetical: it is what installing this package **from a
directory** produces, because the checkout carries its own devDependencies. So
it is the normal state for anyone developing the framework, and for any app
scaffolded against a local checkout. A build never reaches the check, so
everything works right up until `vite dev`. Resolving from the app gets its
plugin copy, whose own `vite` import then resolves to the app's Vite too — one
pair, and the check passes.

### `vite build` Freezes Pages Itself

The prerender runs in the plugin's `buildApp` hook, which is the first moment
all three bundles exist — prerendering is the app rendering itself, so it needs
what the build just produced. `rscKit()` is ordered after
@vitejs/plugin-rsc's plugins, so its `buildApp` runs last.

Automatic because the alternative is a second command, and forgetting it costs
the whole difference silently: every page still works, each one just renders
again for every visitor. Measured on a page with one 40 ms query, 7.8 ms frozen
against 55.7 ms rendered; on a page that does no work the difference is about a
millisecond, so the benefit is entirely a function of how expensive the page
is.

`prerender: false`, or `RSC_PRERENDER=0` for a host driving the build out of
process, turns it off. The opt-out is not decoration: prerendering **runs
application code**, so it inherits every dependency that code has — a database,
an API credential — and none of those are reliably present in a CI container.
A route that throws fails the build, which is right and is the wrong thing to
be stuck with when the cause is the build machine rather than the page. Off in
watch mode regardless.

A page that exports `revalidate` is rendered too, as Next does ISR, but never
frozen: `prerenderKept()` writes `{key}.isr.html`, `.isr.flight`, one
`.isr.seg{n}.flight` per depth and `.isr.json` (revalidate, builtAt, the
`cache()` tags the probe read, the build id, the layouts). The host serves that
copy only after its own page store missed, only for a url with no query, only
from the build that wrote it, and only while `builtAt + revalidate + the stale
window` has not passed and no tag it read has a version newer than `builtAt` -
a tag's version is a time, compared a minute early for clock skew. A
stale copy is served once and refreshed into the store, never written back, so
an instance cannot put an older page over a newer one. `.isr` is in
`STORED_SUFFIX`, so `/x.isr` never reads the file.

What the build refuses and what it leaves to the first visit are deliberately
apart. Reading the visitor fails the build - no copy can be kept for everyone.
`connection()` alone is the page saying it is per request: not a failure. No
backend at build (a Laravel or Go app whose CI builds JS alone), a redirect,
`notFound()`, a timeout, a boundary fallback: a `dynamic` result with a reason,
and the page renders on first visit exactly as before. A render that throws
fails the build, as a frozen page's does and as Next's does - left to a first
visit, a broken page built green. The advice names `prerender = false`, not
`connection()`, which would make the page per request and never kept. A host
whose builds never get the app's database, or whose one build serves many
deployments, sets `RSC_PRERENDER=0` for the whole build: there was briefly a
revalidate-only switch, and it was the same lever with less reach - a frozen
page bakes a template's environment just as a kept one does. `export const prerender
= false` on the page or a layout skips the render for output only the server
can produce; a guarded route and an unlisted `[param]` route are skipped too,
since the probe runs no middleware and a pattern shell is no copy of any page.

### Dev Mode Has Two Update Paths, and Only One Preserves State

A client component is a module the browser holds, so Vite replaces it and React
keeps its state — that is Fast Refresh, and it comes from `@vitejs/plugin-react`
being present. Installing that plugin only when the React Compiler was enabled
left every other app with no Fast Refresh at all: an edit was a full reload and
whatever the component held was gone. The compiler is the conditional *option*
(`react({ compiler: true })`), never the plugin.

A server component is not such a module, so nothing can be swapped.
@vitejs/plugin-rsc reports the change instead, sending `rsc:update` on the
client channel, and the generated browser entry listens and calls
`refresh('all')`. Without a listener an edit reaches the server and stops
there.

`'all'` rather than `'page'` because a layout is a server component too. The
choice costs nothing: a client component below is remounted either way, since
the new payload carries a fresh reference to its module — verified at both
boundaries, state reset in both. Do not go looking for a boundary that keeps
it.

### Retention Puts More Than One `<title>` in the Head

A page's `<title>` is rendered inside its own tree so React 19 hoists it into
`<head>`. A retained page is still mounted — that is the whole point of
retention — so its `<title>` is still in the tree and gets hoisted too.
`document.title` reads the **first** element, which is the oldest retained
page's, so the title lags a navigation behind:

    path /about, document.title "Home", <head> holding <title>Home</title>
    and <title>About</title>

It reads as a race — it depends on which pages happen to be retained and shows
up when clicking quickly — and it is not one. A settled navigation is wrong in
exactly the same way.

`DocumentTitle` settles it with an effect, because `<Activity mode="hidden">`
tears effects down and re-runs them on show: exactly one page's effect is live,
the visible one, so it needs no notion of navigation or history. The `<title>`
element stays for the server render and for a route with no runtime.

**The `if (bootstrap)` guard on it is load-bearing.** It is a client component,
and one on a route that ships no runtime is refused by the *prerender* — not by
`vite build`, which is where I first looked. The fixture's `app/plain/page.tsx`
carries a `metadata` export for no other reason than to give that refusal
something to catch: with the guard, `prerender.test.ts` passes; without it,
"renders to html with no bootstrap" fails.

### A Shell Probe Without a Page Key Is a Pattern Probe

`handleRscPprShell` settles the page's params only when it is given a
`pageKey` — the url this shell will be served for, when it is served for
exactly one. Without one the params never settle, which is right for a
parameterised route whose urls were never listed and wrong for everything else.

The Laravel path dropped it in two places at once: The Laravel host, back when it drove the render itself, dropped it in two
places at once, so every shell was rendered as a pattern shell.

Invisible until a page actually awaits its params. One that reads them
synchronously renders regardless; one that awaits suspends immediately, and
what gets frozen is its loading fallback **as a bare fragment** — 422 bytes, no
`<html>`, no bootstrap script — so the browser has nothing to hydrate and the
page stays blank forever. The tell is a `.ppr.html` of a few hundred bytes next
to siblings of ten or twenty kilobytes.

With the key passed, a route that listed its urls stops being PPR at all: the
page renders whole at build time and is frozen as `.html` plus its flight
variants, which is what it should always have been.

`prerenderPprShell()` is the one caller that must keep passing nothing — it
renders the pattern with `__ppr__` placeholders, where any settled value would
be an invention.

### Every Render Needs the Request Envelope

`rsc()` sent none. It is the non-streaming path, used only by an interception,
which is why only interceptions broke.

Without `url` and `headers` the render opens no request scope, so the
`searchParams` promise every page and slot is handed **rejects** rather than
resolving. `pageSearchParams()` attaches a `.catch()` so nothing is reported,
React never finishes serializing the tree, and the render never answers. The
caller gives up on a timeout, with a message about the transport — which is not
involved — and nothing in either log names searchParams.

The tell: make the same call by hand with `url` and `headers` and it answers in
milliseconds; drop those two fields and it never answers at all. Worth doing
before believing any theory about pools, concurrency or timeouts.

### A Refresh Has to Put Back Every Scroll Position, Not Just the Window's

`refresh('all')` clears `heldLayouts`, so the server answers at depth 0 and the
root is replaced. The window survives that — the document element is not the
node being swapped — but every element with its own overflow is a **new node
starting at zero**. On the docs app that is the sidebar, and it jumps to the top
on every refresh while the window looks fine, which is why `preserveScroll`
appeared to work.

Three things this needed, each of which failed silently on its own:

**Capture and restore must use the same predicate.** Recording the elements
that *are* scrolled and restoring over the ones that *can* scroll does not line
up — `<html>` can scroll on any long page, takes index 0, and the sidebar's
position is applied to the wrong element or dropped by the tag guard.

**One pass is too early.** `root.render()` schedules the update rather than
performing it, and the navigation promise resolves when React is handed the
tree, not when it has committed. A single restore writes onto the nodes about
to be discarded. It re-applies for a few ticks instead.

**`setTimeout`, not `requestAnimationFrame`.** A hidden tab runs no animation
frames at all, so an rAF-based restore never fires for a refresh in a
background tab. It also makes the whole thing untestable through an automated
browser, where the tab under test is usually hidden — three fixes in a row read
as "no effect" for that reason alone. Check `document.visibilityState` before
believing a browser result about timing.

### The Engine Is a Separate npm Package
The JavaScript half — plugin, build CLI, host, client runtime — publishes as
`@rsc-kit/core` and is backend-agnostic; this Composer package is one host for
it and carries no copy. A backend no longer locates it at all — the two processes speak HTTP, so
nothing outside JavaScript needs to find, launch or supervise the engine.

Ambient types are split by owner. `rsc-types.d.ts` is the engine's
(`Metadata`, `GenerateMetadata`), copied into the app verbatim. `rsc-env.d.ts`
declares the host global under whatever name the host configured. Both are
written by the build, into `sourceDir` — where the app's imports and its
typechecker can reach them. The global must be declared in exactly one of
them — two ambient declarations of the same function conflict.

### The Plugin Assumes No Backend
`rscKit()` is published on its own, so it defaults to nothing a particular
host does: no `route.php`, no `laravel-rsc` import prefix, no
`resources/js/rsc` or `bootstrap/rsc`. Its defaults are plain Vite ones —
`src/app` in, `dist/client` + `.rsc-kit` out. A backend's conventions are
options in the app's own `vite.config.ts` (`sourceDir`, `hostManifest`,
`hotFile`), and there is no second way in: a Laravel command once drove the
build and passed them through the environment, and the options and variables
that existed only for that are deleted - `interceptManifestFile`,
`routeConfig`, `packageAlias`, `devOrigin`, `staticPayloads`, and the
`RSC_SOURCE_DIR`, `RSC_EXPORT_PATH`, `RSC_WATCH` and `RSC_DEV` spellings.
Vite does not typecheck a config, so a removed option is refused by name
(`REMOVED_OPTIONS` in `vite.ts`) with what to do instead, never read as
silence. `tests/js/generic-host.test.ts` fails if a backend-shaped default
reappears, and builds a host that passes nothing.

### Tailwind Needs @source
The build compiles no CSS itself — it runs the project's own Vite config, so an
app adds `@tailwindcss/vite` there like any Vite project. It must also declare
`@source` for its RSC source directory: server components never enter the client
module graph, and Tailwind's automatic detection roots at the Vite root, so
without it the utilities layer comes out holding only classes scraped from the
generated entries. The build still succeeds — nothing warns. Both halves are
pinned in `tests/js/tailwind.test.ts`. One more ordering trap: Tailwind emits
arbitrary media variants (`min-[901px]:`) *ahead* of the named breakpoints, so a
`md:` rule lands last and wins at every larger width. Declare a real breakpoint
in `@theme` instead.

### `source_dir` Is Not the Host's to Know
Where the app tree lives is declared in `vite.config.ts`
(`rscKit({ sourceDir: 'resources/js/rsc' })`), not in `config/rsc.php`.
Everything that reads it is the build.

A host reads the route table the build writes (`routes.json`) and nothing
else: it never walks the tree at boot. So route registration guards on the
manifest existing rather than on a source directory. And a manifest-shape
change takes two builds to settle, because registration boots from the
*previous* build's manifest — the first build after such a change registers
from the old shape and writes the new one. It is self-healing, but a one-build
discrepancy is expected, not a bug.

### Development Keeps React's Real Errors
`vite dev` runs React's development bundle, so a failure reads as "Maximum
update depth exceeded" rather than "Minified React error #185" and a link. A
build is production, always: `vite build` is production mode unless passed
`--mode development`, and nothing here passes it. `./internal/build`
(`build-rsc-vite.ts`) is the engine's own suite building its fixtures - it
finds the project's config (`RSC_VITE_CONFIG` names one) and runs `vite build`
on it, nothing more.

### Test Navigation as a Journey
`tests/js/navigationJourneys.test.tsx` drives the real router — its prefetch
cache, history handling and restore path — against a stand-in server that
answers the segment protocol. Every navigation bug this feature produced lived
in a journey rather than a unit, and the store, boundary and depth arithmetic
each passed their own tests throughout: hover-then-click, a section with its
own layout, forward-then-back. Add a journey there when changing navigation,
not another unit test.

Two things it has to do that a browser would not. Retained pages stay in the
DOM, so assert on visibility rather than presence — and happy-dom has no layout
engine and reports client rects for hidden elements, so read the inline
`display` Activity sets instead of geometry.

### An Interception Fills a Slot, It Does Not Replace the Page
A host that can render a region on its own answers an intercepted navigation
with the interceptor alone, marked `X-RSC-Revalidate: <slot>`, and the client
puts it in the slot. The page underneath is never touched, so opening a modal
from a half-filled form keeps the form — and closing costs no request at all,
because the page beneath never left. `navigate` remembers the url an
interception was opened over for exactly that.

The JS host does this; Laravel still answers with a re-rendered segment, and
the client falls back to the section below when no such header arrives. Both
paths are covered in `navigationJourneys.test.tsx`. The fallback is why that
older behaviour is still described here.

### Leaving a Re-Rendered Interception Re-Renders the Slot Owner
An interceptor replaces a slot on the layout that declares it, so leaving the
intercepted view has to render that layout again for the slot to fall back to
its default. `navigate` remembers the depth an interception was applied at and
claims only that many layouts on the next ordinary navigation, which forces the
server to re-render the owner. Without it the next payload replaces only the
page below that layout and the modal stays open over it, with the URL already
changed.

`segmentStart` on the engine covers the way in — widening a render that would
otherwise skip the owner. This is the way out; both are needed.

The prefetch cache has to be checked against the chain the navigation is about
to *claim*, not the one currently mounted. A pointer hovers a link before
clicking it, so hovering Close prefetches against the full chain; reusing that
entry skips the layout holding the modal and leaves it open over the page
behind. A scripted `.click()` never hovers, which is why this reproduces with a
mouse and not in a script.

### A Prefetched Payload Is Partial Too
`prefetch` is a real request and goes out with the chain the client holds, so
the server answers with the page alone. The cache entry therefore stores the
segment depth and layout chain beside the tree, and the chain it was fetched
against — a partial only composes against that one, so an entry whose
`heldWhenFetched` no longer matches is discarded rather than used. Dropping the
depth on a cache hit makes the client treat a segment as a whole document and
replace the root with a page that has no layouts: content on a blank page, no
nav, no stylesheet, only after a hover.

### A Warm Follows Redirects, and the Walk Is Capped
A prefetch that lands on a redirect keeps the guard's answer and prefetches the
destination; a touch then warms the held entry by following that redirect to
the destination's entry. Two entries can point at each other — a guard's
answer kept from before a sign-in beside the live one after it — and a
destination can normalise to the key of the entry that named it (`/agent/` to
`/agent`). Every entry in such a chain is settled, so following it is a chain
of resolved promises: no request, no yield, nothing in the console, the tab at
100% until it is killed. `warm` carries the keys it has followed and stops at
one it has seen, the cap `navigate` already applies with `MAX_REDIRECTS`.

### Retained Pages Are Still in the DOM
A boundary keeps recently shown pages mounted behind `<Activity mode="hidden">`,
which is what makes returning restore a half-typed form: hidden tears down
effects but keeps state, where unmounting throws it away. They stay in the
document, so `document.querySelector` can reach a retained page — check
visibility, not presence, when asserting on the current one. React sets
`display: none`, so they are out of the accessibility tree.

Retention is bounded (`RETENTION`) because hidden trees keep their DOM, and
ordered by visit rather than insertion so bouncing between two pages evicts
neither. The store's state objects are immutable: `useSyncExternalStore`
compares snapshots by identity, and building a fresh one per read reads as
"changed every render" — it loops until React throws #185, which reaches the
browser as a blank page.

### Partial Navigation Payloads
A navigation sends `X-RSC-Segments` — the layout chain the client has mounted,
outermost first. The host compares it with the route's chain
(`sharedDepth` in `host.ts`) and passes the shared depth to the engine as
`from`; the response reports `X-RSC-Segment-Depth` (the boundary the payload
replaces, 0 meaning a whole document) and `X-RSC-Layouts` (the chain to send
back next time). Depth 0 replaces the root and clears the store; anything
deeper goes to that boundary.

The engine decides the real depth, not the host: `segmentStart` widens the
render when an interceptor targets a slot on a layout that would otherwise be
skipped, because the override could never reach a layout the client is keeping.
Metadata always resolves against the FULL chain — a title template lives on an
outer layout, and a partial render still has to produce the same `<title>`.

Prerendered routes answer partially too. Alongside `{path}.flight` the build
writes one variant per depth — `{path}.seg1.flight`, `{path}.seg2.flight`, … —
each rendered with that many layouts left out, and the host (`host.ts`) serves
the one matching the depth this client shares. One variant is not enough: a section
with its own layout has a longer chain than the page you came from, so the
shared depth is less than the whole chain and only the variant for that depth
fits. Without it every navigation to a prerendered route is a
whole document, which replaces the root and unmounts the pages retained behind
it: the form you were filling in does not survive going back. Most routes in a
real app are prerendered, so that is the common path, not an edge case.

### A Route Can Ship No JavaScript
A page stored whole whose rendered tree has no client component, no form with
a server action and no Suspense boundary left to fill is HTML and stops: no
bootstrap script, so no React, no Flight client, no router. There is no
setting in either direction - the check reads the rendered tree. The floor
that buys back is ~70kB gzip, of which react-dom alone is ~54kB — paid the
moment anything hydrates, on a page that may have nothing to hydrate.

Two things make it possible. The SSR entry omits `bootstrapScriptContent`, and
`buildElement` omits the `SegmentBoundary` — the boundary is itself a client
component, so leaving it in means no page can ever be JS-free.

A page with a client component keeps the runtime rather than shipping without
it: a client component without a runtime is inert markup, a button that does
nothing. The render returns the names of the components responsible
(`clientComponents`), because they are usually inherited from a shared layout
rather than written on the page.

### Segment Boundaries
`buildElement` puts a `SegmentBoundary` client component between each layout and
its children, depth 1 being everything below the root layout. It is the seam a
navigation can replace on its own: server components cannot be re-rendered on
the client, so the swap point has to be a client component reading from
`segmentStore`. With nothing stored a boundary renders the children the server
sent, which is the behaviour that existed before boundaries — that default is
what lets them ship ahead of partial responses.

`setSegment(depth, tree)` drops every deeper segment, which belonged to the page
being replaced; leaving them would render the previous page inside the new one.
A deployment must `clearSegments()`, since a retained layout from the old build
has no claim on being right for the new one.

### Slots Belong to the Layout That Declares Them
Parallel slots are collected by walking up from the page to the app root, so an
`@slot` directory sits at some level and belongs to the layout in that
directory. Composition attributes each slot by its own component path —
`app/docs/@modal/default` is declared in `app/docs` — rather than handing every
slot to the innermost layout, which drops any the innermost does not declare.
Nothing errors when that happens: the page renders and the modal is simply
absent.

Assert this on rendered HTML, not the Flight payload. An unused prop is still
serialized, so the payload contains the slot component whether or not any
layout rendered it — which is how a test for this passed while the bug was
live.

### Route Interception
- `(.)/(..)/(...) ` patterns in `@slot` directories are intercepted routes
- Intercept pages are excluded from normal route registration
- Prefetch cache uses `__intercept:slot:url` key to separate intercepted vs full-page responses
- The `X-RSC-Intercept` and `X-RSC-Referer` headers control server-side interception
- A host that answers with the interceptor alone says so with
  `X-RSC-Revalidate: <slot>`; without it the client treats the answer as a
  segment of the page and replaces it
