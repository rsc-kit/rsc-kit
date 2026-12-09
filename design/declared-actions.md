# Declared actions: nothing reaches the network by accident

Status: approved design, not implemented. This file is the brief for whoever
implements it. Three repositories change, and they release in a fixed order
(see "Release order"):

| Repo | Path | Package |
|---|---|---|
| engine | `~/Herd/rsc-kit` | `@rsc-kit/core` 0.52.0, `@rsc-kit/press`, `create-rsc-kit`, `@rsc-kit/mcp` |
| Laravel | `~/Herd/lara-bun` | `rsc-kit/laravel`, next minor |
| Go | `~/Herd/rsc-kit-go` | `rsc-kit/go`, next minor |

## The problem

Every export of a `"use server"` module is an HTTP endpoint, and so is every
public method of a backend action class. A helper exported for a sibling file
(`getSession(id)`) is callable by anyone with any arguments. The build prints
"N actions run no middleware", but only as a warning, only at build time, and
it cannot tell an intended public action from an accident.

## The rule (all three repos)

1. **Every action is declared.** It is `guarded` (something checks who is
   calling before the body runs) or `public` (the author wrote down that
   anyone may call it). Anything else does not build and does not run.
2. **No schema, no input.** An action receives only what a schema or a typed
   signature has checked. What is not declared is not delivered.
3. **There is no opt-out.** No option, no per-file switch, no wrapper for a
   plain function. If a real case cannot be expressed, the builder is
   extended; an escape hatch is not added.
4. **A guarded action stops a stranger, and a test proves it** (the anonymous
   probe).

The word is `public` everywhere: `.public()` in JS, `#[PublicAction]` in PHP,
`rsckit.Public` in Go, `"public"` in the manifest.

---

# Part 1 — the engine (`~/Herd/rsc-kit`)

## Standings

Read from marks on the loaded function, never from source text.

| Standing | How the author gets it | Mark(s) |
|---|---|---|
| `guarded` | a client with at least one `.use()` and no `.public()` | `CLIENT_MARK` + new `GUARDED_MARK` |
| `public` | a client that called `.public()` | `CLIENT_MARK` + new `PUBLIC_MARK` |
| `host` | a stub the build generated for a backend action | new `HOST_MARK` (the backend's own standing is in the manifest, see Part 4) |
| `undeclared` | anything else, including a plain function and a client with neither `.use()` nor `.public()` | none |

- `.public()` is a builder method like `.use()`. With both, the standing is
  `public` (a rate limiter is not a check on who is calling).
- `.query()` follows the same rule as `.handler()`.
- The standalone `query(fn)` is **deleted** (delete, not deprecate). A read is
  `client.input(schema).query(fn)`. `fetchQuery` in the browser is unchanged.
  Keep `markQuery` / `isQuery`.
- The engine's own action (`packages/core/src/formSubmit.ts`) gets an
  internal `ENGINE_MARK` from a module that is **not** in `package.json`
  `exports`. It counts as declared and is never listed. Nothing an app can
  import sets it.
- All marks are `Symbol.for('@rsc-kit/core.…')`, set with
  `Object.defineProperty` (non-enumerable). See the comments on `CLIENT_MARK`
  in `packages/core/src/action.ts`.

## Input and bound arguments

An action is called with `(...bound, input)`: zero or more leading arguments
(`save.bind(null, path, id)`) and then one input (a value, or the `FormData`
a form posts).

- `.input(schema)` checks the input, as today.
- New `.args(schema)` checks the leading arguments. The schema validates an
  array (a tuple schema). The handler receives them as `args`.

```ts
export const saveRecord = admin
  .args(z.tuple([z.string(), z.string(), z.string().nullable()]))
  .input(recordSchema)
  .handler(async ({ args: [path, name, id], input, ctx }) => { ... })

<Form action={saveRecord.bind(null, '/admin', 'products', id)} />
```

In `pipeline` (`action.ts`):

- No `.args()` and more than one argument arrives → throw `ActionMisuse`:
  `An action with no .args(schema) was called with bound arguments.`
- No `.input()`: a `FormData` input is dropped (a form always posts one, e.g.
  a sign-out button) and the handler gets `input: undefined`; any other
  non-`undefined` input → throw `ActionMisuse`:
  `An action with no .input(schema) was called with input. Declare the schema, or send none.`
- With `.args()`, `checkOnly`/precognition and the honeypot handling must
  still find the input as the **last** argument. Read `checkOf`, `sprung` and
  `handleAction` in `vite.ts` before changing the call shape.

Types follow, so the mistake fails the typecheck first:

- `Action<…>` becomes `(...args: [...Args, input]) => …`; with no schema the
  input position is `form?: FormData`; `Query` with no schema is `() => …`.
- `HandlerArgs` gains `args: Args` (default `[]`).

Middleware also receives what was checked, so a check can depend on it (this
is where "may this user touch this id" goes):

```ts
.use(async ({ ctx, args, input, next }) => { ... })
```

`args` and `input` are the validated values, typed from the `.args()` /
`.input()` that precede the `.use()` in the chain, `unknown` otherwise.
Validation already runs before middleware; keep that order.

## What the author sees

```ts
// src/server/client.ts
export const authed = createActionClient().use(requireUser)
export const open = createActionClient().public()
```

```ts
'use server'
export const renameTeam = authed.input(schema).handler(...)     // guarded
export const subscribe = open.input(email).handler(...)          // public, on purpose
export const getListings = open.input(filter).query(...)         // public read
export async function getSession(id: string) { ... }             // undeclared: build fails
```

```
  ✗  1 export of a "use server" module is not declared an action:
       getSession (src/actions.ts)
     Every export of a "use server" module is a public endpoint. Build it from an
     action client: with a check (.use), or .public() if anyone may call it.
     Or stop exporting it.

  ℹ  3 public, callable by anyone: subscribe, getListings (src/actions.ts); Newsletter.join (backend)
```

The `public` line is printed whenever there is one, and includes backend
actions the manifest marks public.

## Enforcement

- **Build**: fails, naming every undeclared export and its file.
- **Runtime**: `knownAction()` (action endpoint and no-JS form post) and
  `handleQuery()` answer an undeclared action exactly as an unknown one (404).
  `console.error` once per id; in dev the overlay carries the build's message.
- **Dev, before anything is called**: on start and when a file whose first
  statement is `"use server"` changes, import it through the rsc
  environment's module runner, run `actionStanding` over each function
  export, and `logger.warn` the undeclared ones in the build's wording. If the
  imported exports do not carry the marks, stop and report; do not fall back
  to reading source.

### As built (deviations and additions)

- **`host` stubs a hand-written module stands in for** (e2e's, an app's own
  `markHostAction(fn, 'Queue.busy')` from `@rsc-kit/core/internal/form-args`):
  their standing comes from `rscKit({ hostStandings })`, merged over the
  manifest's `standings`. With `hostActions` given, each target must have one.
- **`engine`** is a fifth standing (`actionStanding` returns it); it is
  declared and never listed.
- **`.input()` is marked** (`INPUT_MARK`, `declaresInput`), so the audit and
  `createTestApp().actions()` say whether an action takes input.
- **`rsc-actions.json`** is written beside the bundle, before the build fails,
  for `createTestApp()` and for looking at a failed build.
- **`.input(formData)`** (`formData` from `@rsc-kit/core/action`) hands the
  handler the posted `FormData` unread, for a handler that parses its own
  fields (press's `parse`). Anything else as its input is refused.
- **A built action is a `<form action>`**: `action.ts` augments React's
  form-action union with `(formData: FormData) => Promise<ActionResult>`, so
  no cast.
- **`NO_INPUT` is exported** (`@internal`): a library that exports a client
  (press's `pressAction`) otherwise fails declaration emit.
- **An inline `"use server"` function** (`$$hoist_<n>_<name>` from plugin-rsc)
  cannot be declared. The build, and the runtime's refusal, name it by its own
  name and say to move it into a module, passing what it closed over with
  `.bind()` and `.args()`.

## Tests an app gets (`createTestApp`)

`app.actions()` → `{ name, file, standing, input: boolean, args: boolean }[]`
for every action, backend ones included (file `"backend"`, standing from the
manifest). Pins the public surface:

```ts
expect((await app.actions()).filter((a) => a.standing === 'public').map((a) => a.name))
  .toEqual(['subscribe', 'getListings'])
```

`app.anonymous()` → the anonymous probe. For every `guarded` action, JS or
backend, it asks "does a caller with no cookies and no Authorization header
get past the checks?" without validating input and without running the body:

- JS action: run the middleware chain in probe mode. Build on
  `checkingOnly()` (`request.ts`); add a probe flag that also skips
  validation and hands middleware `args: undefined, input: undefined`.
- Backend action: a host call with `probe: true` (Part 4).

Each action lands in exactly one list:

```ts
const probe = await app.anonymous()
expect(probe.passed).toEqual([])   // guarded, and a stranger got through
// probe.refused: turned away (a refusal, 401/403, or a redirect)
// probe.errored: the check threw something that is not a refusal - cannot tell
```

Only a real refusal counts as refused (`isActionRefusal`, `turnedAwayStatus`,
`isRedirectSignal`). A `TypeError` from a middleware that read `args` is
`errored`, not `refused`, so a crash cannot pass for a check. The docs say
what this does not prove: ownership and role checks.

## Engine implementation, in order

Branch off an up-to-date `main`. Read `CLAUDE.md` first. Each phase ends
green: `bun run test` and `bun run typecheck` in `packages/core`.

**E1 — builder (`action.ts`, `query.ts`).** Marks; `.public()`; `.args()`;
`args`/`input` to middleware; the input rules; the type changes;
`actionStanding(fn)`; `markHostAction(fn)`; the internal `ENGINE_MARK` module;
delete `query()`. Unit tests in `tests/js/action.test.ts`: one per standing
row, each input/args rule, middleware receiving validated values.

**E2 — stubs and the engine's action.** `formSubmit.ts` marked with
`ENGINE_MARK`. `renderHostActions()` (`vite.ts` ~4045) emits
`markHostAction(<name>)` per stub, imported the way stubs import from
`formArgs`; read the whole function first (overloads, renamed exports).
Delete the path regex `/(^|[\\/])server-actions[\\/]/` (~3334).

**E3 — report and enforce.** `auditActions` in the generated entry (~5914)
returns `standing`, `checks`, `args`; update the outer one (~3030),
`ReportedAction` in `buildReport.ts`, and `tests/js/engine.test.ts` ~640.
Replace the "run no middleware" block (~3325) with the output above; on a
failure write `build-report.json` first, then fail the build the way this
function already fails one. Runtime checks in `knownAction()` (~7737) and
`handleQuery()` (~7670). Tests with a small separate fixture holding one
undeclared export: 404 on all three paths, build fails and names the file.

**E4 — manifest standings.** Read `standings` from `rsc-host.json` (Part 4).
A manifest with a non-empty `actions` and no `standings`, or an action with no
entry, fails the build: `[rsc-kit] rsc-host.json has no standing for Orders.create.
Update rsc-kit/laravel (or rsc-kit/go): every backend action is guarded or public.`

**E5 — `createTestApp`.** `app.actions()` from `build-report.json` beside the
bundle; `app.anonymous()` via a new export of the generated entry. Tests: a
middleware that refuses without a session → `refused`; one that always calls
`next()` → `passed`; one that throws a `TypeError` → `errored`; a backend
action through the test host's `probe` answer.

**E6 — dev report.** As under "Enforcement".

**E7 — conformance.** The cases in Part 4, in `packages/core/src/conformance.ts`,
and `PROTOCOL.md`.

**E8 — everything in the repo conforms.** Nothing below builds until migrated.
Use a client with a check where the code is about a signed-in user, a
`.public()` client where it is for anyone.

- `packages/core/tests/fixtures/rsc-app/actions.ts`, `uiActions.tsx`
- `e2e/src/actions.ts` and every other `"use server"` file under `e2e/`
- `examples/app` (`actions.ts`, `queries.ts`), `examples/cloudflare`, `examples/admin`
- `packages/press/src/admin/actions.ts` and `forms/actions.ts`: these take
  bound arguments and check inside (`allowOf`, `panelAt`). Rebuild them on a
  press-internal client: `.args(...)` for the bound part, and the existing
  check moved into a `.use()` that reads `args`. `forms/submitForm` is for
  anyone: a `.public()` client. Raise press's `@rsc-kit/core` peer range.
- `packages/create/src/templates.ts` (generated code and AGENTS text), its tests
- Every docs snippet: `git grep -ln "use server" docs/src/content/docs`

**E9 — docs and agents, same PR.** `guides/server-actions.mdx` (the warning
moves to the top; new "Declaring an action"; `.args()`; the input rule),
`guides/authorization.mdx`, `guides/queries.mdx`, the testing guide
(`app.actions()`, `app.anonymous()`), an upgrade note for 0.52, an MCP recipe
and a FACTS line (`packages/mcp/tests/coverage.test.ts`), a "Critical
Patterns" entry in `CLAUDE.md`.

Verification: core tests and typecheck; `bun test` in `packages/mcp` and
`packages/create`; e2e (`cd e2e && bun run core && bun run build`, then
`CI=1 npx playwright test --reporter=line`); runtime size (build core, then
`bun scripts/runtime-size.mjs`; limit 9,790 B, do not raise it). For each new
test, revert the change it covers and confirm it fails.

---

# Part 2 — Laravel (`~/Herd/lara-bun`)

Today: every public, non-static, non-magic method of a class under `app/Rsc`
is discovered (`CallableRegistry::discover`), including inherited ones.
Guards are attributes on the class, its parents or the method
(`CallableRegistry::GUARDS`: `Middleware`, `Authorize`, `Authenticated`,
`Can`; resolved by `resolveAttributes`). An action with no guard runs for
anyone, and a public helper method on an action class is an endpoint: the
same accident as `getSession`.

Scope: **actions only** (what `rsc-host.json` lists under `actions`). An
`rpc()` function is called by the renderer with the shared secret, never by a
browser, so it is not given a standing.

## Rule

- `guarded`: `resolveAttributes` yields at least one guard after
  `WithoutMiddleware` is applied.
- `public`: new attribute `RscKit\PublicAction`, on the method or the class
  (a parent's does **not** inherit: public is said where the action is
  written). A guard and `#[PublicAction]` on the same action is an error:
  say which one you mean.
- Neither → undeclared.

```php
#[Authenticated]
class Orders
{
    public function create(StoreOrder $request) { ... }   // guarded by the class
}

class Newsletter
{
    #[PublicAction]
    public function join(JoinRequest $request) { ... }
}
```

Input ("no schema, no input"): every parameter of an action must be
checkable from its declaration. Allowed: a `FormRequest`; a scalar or enum
type (`int`, `string`, `bool`, `float`, a backed enum, nullable forms); a
route-bound model; anything the container injects (`Injected`). Refused:
no type, `mixed`, bare `array`, `object`. An array payload comes through a
`FormRequest`.

## Enforcement

- `rsc:host-manifest`, `rsc:cache` and `make:rsc-action` fail, naming every
  undeclared action and every unchecked parameter, in the wording of the
  engine's build. Follow how `deadGuards()` is reported today.
- `CallableRegistry::execute` refuses an undeclared action as an unknown
  function (same reply as a name that does not exist), for the case where the
  manifest is stale.
- `make:rsc-action` writes a guard by default (`#[Authenticated]`) and takes
  `--public`.
- `rsc-host.json` gains `standings` (Part 4).
- `probe: true` on a host call (Part 4): run the action's guards as the
  request stands, skip validation, never call the method. The existing
  check path (`$validate`, `markPrecognitive`) already stops before the body.

## Tests and docs

Pest: discovery of each standing, the inherited-helper case, each refused
parameter type, the guard-plus-public error, the stale-manifest refusal, the
probe. `ConformanceServiceProvider` gets the functions Part 4 names. The Boost
skill and `tests/Unit/BoostSkillTest.php` change in a PR merged **after** the
engine release. Run `vendor/bin/pint --dirty --format agent` and
`vendor/bin/pest --compact`.

---

# Part 3 — Go (`~/Herd/rsc-kit-go`)

Today: `RegisterAction(name, Func)` (raw arguments) and
`HandleAction(name, fn)` (typed by reflection). `Registry.Middleware`
registers page guards; **confirm by reading `rsckit.go` that an action has no
guard of its own** before starting. If that is right, every Go action is
unguarded unless its body checks.

## Rule

The compiler enforces it: the standing is a required argument.

```go
r.HandleAction("Orders.create", createOrder, rsckit.Guarded(requireUser))
r.HandleAction("Newsletter.join", join, rsckit.Public)
```

- `type ActionGuard func(ctx context.Context) error`; returning
  `ErrUnauthenticated` / `ErrUnauthorized` (use the package's existing
  errors for 401/403) refuses. Guards run before arguments are bound.
- `rsckit.Guarded(guards ...ActionGuard) Standing` panics at startup with
  zero guards. `rsckit.Public` is a `Standing` value.
- `RegisterAction` is **deleted**: an action is typed or it does not exist.
  The typed signature is the schema; `Validates` / `CheckInBrowser` are
  unchanged. Arguments that do not fit already fail the call.
- `Handle` (an `rpc()` function) is unchanged, for the reason given in Part 2.

`Manifest` gains `Standings` (Part 4). The callback handler answers
`probe: true` by running the guards only. Update `contract_test.go`,
`hardening_test.go`, the README and `laravelgo` if it registers actions.

---

# Part 4 — the wire, and conformance

`PROTOCOL.md` and `packages/core/src/conformance.ts` change with the engine;
Laravel's `tests/Conformance/ConformanceServiceProvider.php` and Go's
conformance server get the same functions.

**Manifest.** `rsc-host.json` gains:

```json
"standings": { "Orders.create": "guarded", "Newsletter.join": "public" }
```

One entry per name in `actions`, values `guarded` or `public` only. An old
engine ignores the key (confirm with the current engine's manifest reader
before releasing a backend).

**Probe.** A host call body may carry `"probe": true`. The backend runs the
function's guards with the request as it arrived, does not validate, does not
call the function, and answers 200 `{ "probe": "passed" }`, or the status it
would refuse with (401, 403, a redirect as 200 with `redirect`) for
`refused`. A probe is never batched. A probe of a `public` action or an
`rpc()` function answers `passed`.

**New conformance functions** (each backend registers them):

| Name | What it is |
|---|---|
| `Conformance.guardedAction` | action, guarded by "signed in"; its body records that it ran |
| `Conformance.publicAction` | action, public; returns a value |
| `Conformance.ranGuarded` | rpc function: whether `guardedAction`'s body has run |

**New cases:**

1. the manifest gives every action a standing, and only `guarded` or `public`
2. a guarded action, called with no session, is refused 401 and its body did not run
3. a public action, called with no session, runs
4. a probe of a guarded action with no session is refused, and its body did not run
5. a probe of a guarded action with a session passes, and its body did not run
6. a probe of a public action passes
7. a probe skips validation: a guarded action probed with no arguments answers by its guards, not 422

Cases 2 and 5 need a signed-in call; use what the suite already does for
"not signed in is the engine's ServerAuthenticationError" (~line 321).

---

# Release order

Nothing is released by the implementer. The order, for whoever does:

1. **Backends first**: `rsc-kit/laravel` and `rsc-kit/go` with standings in
   the manifest, the probe, and enforcement. They work with the current
   engine, which ignores the new key.
2. **Engine**: `@rsc-kit/core` 0.52.0 (requires `standings`), with press,
   create and mcp.
3. **After**: the three starter kits, the Boost skill (Laravel), the Go
   README. Each kit's actions are migrated before its own release.

# Rules for the implementer

- One PR per repo. Do not release, tag or bump versions. No `--admin` merge,
  no force-push. In `lara-bun` and `rsc-kit-go`, do not push without being
  told to.
- No `Co-Authored-By` line; no "Generated with Claude Code" in a PR.
- Do not touch `git stash`; do not read `.env` files.
- If a decision is not covered here, stop and ask rather than choosing. In
  particular: do not add an escape hatch to make a migration easier.

# Not covered, on purpose

- Whether a check is the right check. The probe proves a stranger is stopped;
  ownership and roles are logic, and `args`/`input` in middleware is where
  that logic goes.
- "No client component imports this action": an action passed to a form from
  a server component is used and never imported by client code.
