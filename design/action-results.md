# One action result: a backend stub answers as a JavaScript action does

Status: approved design, not implemented. One repository changes:

| Repo | Path | Package |
|---|---|---|
| engine | `~/Herd/rsc-kit` | `@rsc-kit/core` 0.53.0, `@rsc-kit/press`, `@rsc-kit/mcp`, `create-rsc-kit` |

`rsc-kit/laravel` and `rsc-kit/go` do not change: the host-call wire is the
same. What changes is what the stub the build writes for a backend action
resolves with.

## The problem

An action has two shapes today, depending on who wrote it.

```ts
// A JavaScript action, built on createActionClient()
await placeOrder(form)
// → { data: { id: 7 } }
// → { serverError: 'Out of stock' }
// → { validationErrors: { email: ['…'] } }
// → { redirected: '/login' }

// A backend action's stub (Laravel, Go)
await orders.create(form)
// → { id: 7 }                                    the value itself
// → throws ActionRefusedError('Out of stock')    a refusal
// → throws ServerValidationError(…)              invalid fields
// → { redirected: '/login' }                     a redirect (a Redirected)
```

`<Form>` and `useAction` read both, so a form does not notice. Anything that
awaits an action itself does, and three things follow from it:

1. **One UI cannot serve two backends.** The starter kits share every page and
   component between Laravel, Go and JavaScript. `onSuccess={(message) =>
   toast.success(message)}` gets `'Password updated.'` from a Laravel stub and
   `{ data: 'Password updated.' }` from a JavaScript action. Under 0.52 the
   JavaScript kit's three exports that matched the stubs' shape by being plain
   functions (`settings/password.update`, `settings/profile.update`,
   `passkeys.destroy`) no longer build, and there is no declared way to write
   them.
2. **Errors are exceptions in one and values in the other.** A stub's caller
   needs `try/catch` around `ActionRefusedError`; an action's caller reads
   `serverError`. The skill, the docs and the MCP recipes teach both.
3. **The engine carries machinery to tell them apart.** The browser cannot see
   which function ran, so the server says so in an `X-RSC-Plain` header,
   `useAction` opens a global answer slot to read it, and a refusal from a
   plain function rides as `{ serverError, __rscRefused }` so `callServer` can
   find it and throw. Since 0.52 there are no plain functions left: every
   action is built on a client or is a backend stub. All of that exists for
   the stub alone.

## The rule

**Every action resolves with an `ActionResult`, whoever wrote it.** A backend
stub's value is its `data`, a refusal its `serverError`, invalid fields its
`validationErrors`, a redirect its `redirected`. Nothing a backend answers
rejects the promise except a failure: an unexpected error, a dead backend,
a network that is down.

```ts
const result = await orders.create(form)

if (result.data) router.push(`/orders/${result.data.id}`)
if (result.serverError) toast.error(result.serverError)
```

The PHP and Go code does not change:

```php
public function update(PasswordUpdateRequest $request): string
{
    // ...
    return __('Password updated.');    // the stub resolves { data: 'Password updated.' }
}
```

This is next-safe-action's shape, which the JavaScript side already follows.
The other direction (JavaScript actions resolving with a bare value and
throwing on refusal) was considered and rejected: it breaks every JavaScript
app and makes a refusal something to catch, not something to show.

---

# The engine (`~/Herd/rsc-kit`)

## Where the result is built: in the stub

The generated stub builds the result itself, on the server, around its host
call. Not the browser and not `handleAction`: built in the stub, the shape is
the same wherever the stub is called: from a client component, from a server
component, from a test through `createTestApp`, and as a no-JavaScript form's
`useActionState` state.

`packages/core/src/formArgs.ts` (`@rsc-kit/core/internal/form-args`, which
only generated stubs import) gains:

```ts
export async function hostAction(target: string, args: unknown[], params: …): Promise<ActionResult<unknown>>
```

It calls the host global with `formArgs(args, params)`, as the stub's body
does today, and:

| The backend answered | `hostAction` resolves |
|---|---|
| a value | `{ data: value }` (`{}` for a void method, so `data` is `undefined`) |
| a refusal (`Rsc::refuse`, `abort(429, …)`, `Refuse(503, …)`): `isActionRefusal` | `{ serverError: message }` |
| 401, 403, 404 (`turnedAwayStatus` not null) | `{ serverError: message }` |
| invalid fields (422): `isActionValidationError` | `{ validationErrors: errors }` |
| a redirect | rethrows the redirect signal, as now: `handleAction` turns it into `X-RSC-Redirect`, and the browser resolves `{ redirected }`, as it already does for a JavaScript action |
| anything else | rethrows: a failure, reported and answered 500 as today |

The mapping is the one `refusalAsResult` in `vite.ts` does today, moved, minus
the `__rscRefused` marker.

The generated body becomes:

```ts
export async function create(...args: unknown[]) {
  return await hostAction("Orders.create", args, [/* params */]);
}
markHostAction(create, "Orders.create");
```

## Types

A typed stub is declared `Promise<ActionResult<T>>`, with `T` from the
backend's signature (`void` when it says nothing), in place of
`Promise<T | Redirected>`. The form overload stays as now, with the new result
type: `Promise<void> & Promise<ActionResult<T>>`. An untyped stub is
`Promise<ActionResult<unknown>>`. The generated file imports
`type ActionResult` from `@rsc-kit/core/action` and no longer imports
`Redirected`.

`useAction`'s `DataOf` and `<Form>`'s `SuccessOf` read every action as an
`ActionResult`: the `Exclude<…, Redirected>` branches for a stub go.

## Deleted (delete, not deprecate)

Each of these exists only because a stub answered differently:

- `ActionRefusedError` (from `@rsc-kit/core/errors`, `js/errors.ts`) and every
  `instanceof` check for it (`Form.tsx`).
- `REFUSED` / `__rscRefused`, `refusalOf()` and the throw after it in
  `createViteRscApp.ts`'s `callServer`.
- The `X-RSC-Plain` header (`headers.ts`, `host.ts`, `handleAction`'s `plain`),
  `openAnswer` / `closeAnswer` / `__rscAnswer`, and `useAction`'s branch that
  wraps a plain value in `{ data }`.
- `refusalAsResult()` and the plain-function catch in `handleAction`: with no
  plain functions, an action built on a client returns its refusals itself,
  and a stub's are caught in `hostAction`.
- `Redirected` and `isRedirected` from `@rsc-kit/core/errors`, and the
  `Delivered<T>` type in `action.ts` that excludes it. A redirect is
  `result.redirected` on every action.

**Kept:** `ServerValidationError`. A 422 from the action endpoint itself
(`throwForFailedAction`) and a read's validation failure still throw it; no
action result does.

A test that used to assert a stub rejects with `ActionRefusedError` asserts
`{ serverError }`; one that asserted `isRedirected` asserts `redirected`.

## What a caller loses, on purpose

- **The refusal's status** (`ActionRefusedError.status`: 429, 503). An
  `ActionResult` has no status and a JavaScript action never had one; the
  message is what the visitor reads. If a real case needs it, it is a field
  on `ActionResult` for both, not a stub-only one, and is asked about first.
- **A refusal's data is `result.refusal`.** A backend refusal's data
  (`Rsc::refuse('…', $data)`, `RefuseWith`) is sent to a stub's caller as the
  backend wrote it, and a form's `formRefusal`. There is no `.refusal(schema)`
  on a stub to check it against - nor is the backend's value checked - so it
  is typed `unknown`, for the caller to narrow. Added after 0.53's first cut:
  without it, `Rsc::refuse()`'s data reached nobody but an `rpc()` read.

## A stub called by server code

A stub is also called from server code: a JavaScript action's handler, a
server component. It answers there as everywhere, with an `ActionResult`.

The common case is a handler that hands the backend's answer back:

```ts
export const cancelOrder = client
  .use(/* checks the order belongs to ctx.user */)
  .handler(async ({ ctx }) => orders.cancel(ctx.order))
```

Taken literally, a refusal would become `{ data: { serverError } }`: a
success. So `hostAction` marks the result it builds (a non-enumerable symbol,
`Symbol.for('@rsc-kit/core.host-result')`), and `createActionClient`'s
handler wrapper, when the handler returns a marked result, makes it the
action's own: its `serverError`, `validationErrors` and `data` are the outer
action's. `Delivered<T>` types it the same way: a handler returning
`ActionResult<T>` from a stub has `data: T`.

A handler that awaits a stub and goes on reads the result itself:

```ts
const r = await orders.cancel(ctx.order)
if (r.serverError) refuse(r.serverError)
```

as it would calling any action. The docs say so where they show the first
form.

## The no-JavaScript form

A form posted before the runtime loads gets the action's result as React's
form state. For a stub that was the value or `{ serverError, __rscRefused }`;
it is now the `ActionResult`, as a JavaScript action's always was.

## Everything that says how a stub answers

In the same PR:

- **Docs:** `guides/server-actions.mdx`, `guides/redirects.mdx`,
  `guides/testing.mdx`, `hosts/laravel/server-actions.mdx`,
  `hosts/go/server-actions.mdx`: every `try/catch` around a stub, every
  `isRedirected`, every "a stub resolves with the value". Search the docs for
  `ActionRefusedError`, `isRedirected`, `Redirected` and `ServerValidationError`.
- **MCP:** `packages/mcp/src/recipes.ts` and FACTS, with a line in
  `packages/mcp/tests/coverage.test.ts`: "a backend stub resolves with an
  ActionResult; nothing it answers throws".
- **create templates, AGENTS.md, examples, press:** `git grep` for the deleted
  names. `examples/go-backend/src/app/CreateOrder.tsx` awaits a stub.
- **CLAUDE.md** of the repo, where it describes stubs.

## Tests

- `hostAction` (unit): each row of the table above, including void, a 401
  and a redirect rethrown.
- A handler returning a stub's refusal resolves `{ serverError }`, its
  invalid fields `{ validationErrors }`, its value `{ data }`; the type check
  file says `data` is `T`.
- The generated stub file (`vite.ts` stub tests): a typed stub declares
  `Promise<ActionResult<T>>`, imports `ActionResult`, and no longer mentions
  `Redirected`.
- `useAction` and `<Form>`: a stub's success, refusal, invalid fields and
  redirect reach `onSuccess`, `serverError` / `formError`, `validationErrors`
  / `error()` and the redirect handling exactly as a client action's do. The
  existing tests for the stub path change their expectations, not their
  cases.
- e2e: a Laravel- or Go-shaped stub (the e2e app's host fixture) awaited
  directly in a client component shows `serverError` for a refusal, with
  nothing thrown.
- The client runtime size gate: the deletions should shrink it; it must not
  grow.

---

# After the release (not part of this PR)

- **Starter kits.** The shared UI changes once, in the Laravel kit, then syncs:
  `onSuccess={(result) => toast.success(result.data)}` on the password and
  profile forms, `if (result.serverError) onError(result.serverError)` for a
  passkey, `result.redirected` in place of `isRedirected` in
  `use-two-factor-auth.ts`. The JavaScript kit's three plain functions become
  client actions (`verified.handler(…)`, `confirmed.handler(…)`). All three
  kits move to 0.53.
- **Boost skill** (lara-bun), after the release: a stub resolves with an
  `ActionResult`; `ActionRefusedError` and `isRedirected` are gone.
- **rsc-kit/go README**, where it shows awaiting an action.

# Rules for the implementer

- One PR. Do not release, tag or bump versions. No `--admin` merge, no
  force-push.
- No `Co-Authored-By` line; no "Generated with Claude Code" in a PR.
- Do not touch `git stash`; do not read `.env` files.
- If a decision is not covered here, stop and ask rather than choosing.
