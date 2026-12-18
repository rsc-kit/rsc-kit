// Server actions with a schema, middleware, and types that follow from both.
//
//     export const action = createActionClient({ onError: report })
//
//     export const createPost = action
//       .use(async ({ next }) => next({ ctx: { user: await currentUser() } }))
//       .input(z.object({ title: z.string().min(3) }))
//       .handler(async ({ input, ctx }) => savePost(ctx.user.id, input.title))
//
// `input` is typed from the schema and `ctx` from every middleware that ran, so
// the handler is checked against both without either being written down twice.
//
// The built action RETURNS its failures rather than throwing them, and that is
// not a style choice. React serialises a rejected server action opaquely —
// production strips the message and leaves a digest — so a thrown validation
// error reaches the browser as "an error occurred" and the fields it named are
// gone. A returned object crosses the boundary intact.
//
// Distinct from `middleware.ts` in a route directory, which decides whether a
// page may render. This wraps one action. They are different questions: an
// action is reachable without any page, which is why it defends itself.

import { validateWith, type StandardSchemaV1 } from './js/standardSchema.js'
import { decodeFormData } from './js/formEncoding.js'
import { markQuery, QueryValidationError, type QueryOptions } from './query.js'
import { isRedirectSignal } from './redirectDigest.js'
import { isNotFoundSignal } from './notFound.js'
import { checkedFields, checkingOnly } from './request.js'
import { ServerAuthenticationError, ServerAuthorizationError } from './js/errors.js'

/**
 * What an action answers with. One of `data`, `validationErrors`,
 * `serverError` and `redirected` is set; `refusal` only ever beside
 * `serverError`.
 */
export interface ActionResult<Data, Refusal = never> {
  /** What the handler returned. */
  data?: Data
  /** Field name to messages, in the shape a form already renders. */
  validationErrors?: Record<string, string[]>
  /**
   * The action did not happen, as a message the browser may see: a refusal's
   * own message - see `refuse()` - or something unexpected, reduced by
   * `onError` to one that says nothing a stranger should not see.
   */
  serverError?: string
  /**
   * What a refusal said beside its message - the things blocking a delete,
   * say - checked against the schema the action declared with `.refusal()`
   * and typed from it. Set only by `refuse()`, here or on the backend: a
   * backend stub's is what the backend sent, unchecked, typed unknown.
   */
  refusal?: Refusal
  /**
   * Where the action sent the visitor. Set by the client, which has already
   * started the navigation: the page is on its way there, and there is
   * nothing for the caller to do. Never set on the server side of the call.
   */
  redirected?: string
  /**
   * Set when something in front of the app - a CDN's rate limit, a proxy,
   * the host's edge - answered 429 for it: seconds until trying again may
   * work, null when it did not say. `serverError` is then English ("Too many
   * attempts. Try again in 40 seconds."), for a form with words of its own
   * to replace. Set by the client; an app's own refuse() never sets it, its
   * message already says what it means.
   */
  retryAfter?: number | null
}

/**
 * A middleware that neither continued nor refused.
 *
 * Never reported through `onError`: that reduces an error to a message for the
 * browser, and this one is for whoever wrote the middleware. A check that
 * forgot to call `next()` would otherwise look exactly like a check that
 * passed.
 */
export class ActionMisuse extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ActionMisuse'
  }
}

/** Refuse from inside a handler, naming the fields. */
/**
 * Marks a refusal so it survives a bundle seam.
 *
 * A property rather than `instanceof`, for the reason this project keeps
 * running into: an app's actions are bundled separately from the engine, so
 * each gets its own copy of this module and its own copy of the class.
 * `instanceof` compares identity across that seam and is simply false — and
 * the refusal is then reported as a server error, so the form shows "Something
 * went wrong" instead of naming the fields. Everything works; nothing logs.
 *
 * Symbol.for, so the two copies agree on the key as well as the value.
 */
const VALIDATION_MARK = Symbol.for('@rsc-kit/core.action-validation')

/**
 * Set on every function a client builds, so the build can tell them from a
 * bare "use server" export. The difference is the middleware: a bare export
 * runs with nothing checking who called it, and nothing else in the app
 * would ever say so. Symbol.for, because the build reads the mark from the
 * bundled copy of this module and the app's actions were built by another.
 */
const CLIENT_MARK = Symbol.for('@rsc-kit/core.action-client')

/**
 * Set on an action whose input can be checked without running it: one a
 * client built with an input schema. Without a schema there is nothing to
 * check, and a request on every blur would be asking nobody.
 */
const CHECKS_MARK = Symbol.for('@rsc-kit/core.action-checks')

/** Whether an action can check its input without running - see checkOnly(). */
export function checksEarly(fn: unknown): boolean {
  return typeof fn === 'function' && (fn as unknown as Record<symbol, unknown>)[CHECKS_MARK] === true
}

/** Whether a server action was built by createActionClient, and so ran its chain. */
export function isClientBuilt(fn: unknown): boolean {
  return typeof fn === 'function' && (fn as unknown as Record<symbol, unknown>)[CLIENT_MARK] === true
}

function markClientBuilt<F extends Function>(fn: F): F {
  Object.defineProperty(fn, CLIENT_MARK, { value: true })

  return fn
}

/**
 * An action's standing: who may call it, as its author declared.
 *
 * Every export of a "use server" module is an HTTP endpoint, whether or not
 * anything in the app calls it - a helper exported for a sibling file is
 * callable by anyone, with any arguments. So every one has to say which it
 * is: `guarded` (a client with a check, `.use()`), `public` (a client that
 * said `.public()`), or `host` (a stub the build wrote for a backend action,
 * whose standing the backend declared in rsc-host.json). Anything else is
 * `undeclared`, and does not build and does not run.
 *
 * `engine` is the engine's own action - the form a page posts before its
 * runtime loads - which forwards to an action that is checked in its turn.
 * Never listed, and nothing an app can import sets it.
 *
 * Read from marks on the loaded function, never from the source: a name, a
 * comment or a file layout says nothing about what runs.
 */
export type ActionStanding = 'guarded' | 'public' | 'host' | 'engine' | 'undeclared'

/** A client with at least one `.use()` and no `.public()` built it. */
const GUARDED_MARK = Symbol.for('@rsc-kit/core.action-guarded')
/** A client that said `.public()` built it: anyone may call it, on purpose. */
const PUBLIC_MARK = Symbol.for('@rsc-kit/core.action-public')
/** The build wrote it, for a backend action - see markHostAction(). */
const HOST_MARK = Symbol.for('@rsc-kit/core.action-host')
/** The engine's own - see engineAction.ts. */
const ENGINE_MARK = Symbol.for('@rsc-kit/core.action-engine')
/** Declared bound arguments with `.args()`. */
const ARGS_MARK = Symbol.for('@rsc-kit/core.action-args')
/** Declared its input with `.input()`. */
const INPUT_MARK = Symbol.for('@rsc-kit/core.action-input')
/** Runs the action's checks alone, as a stranger - see probeAction(). */
const PROBE_MARK = Symbol.for('@rsc-kit/core.action-probe')

function marked(fn: unknown, mark: symbol): boolean {
  return typeof fn === 'function' && (fn as unknown as Record<symbol, unknown>)[mark] === true
}

/** Who may call this action, as declared - see ActionStanding. */
export function actionStanding(fn: unknown): ActionStanding {
  if (marked(fn, ENGINE_MARK)) return 'engine'
  if (hostTarget(fn) !== null) return 'host'
  if (marked(fn, PUBLIC_MARK)) return 'public'
  if (marked(fn, GUARDED_MARK)) return 'guarded'

  return 'undeclared'
}

/** Whether the action declared bound arguments with `.args()`. */
export function takesArgs(fn: unknown): boolean {
  return marked(fn, ARGS_MARK)
}

/** Whether the action declared its input with `.input()`: without one it takes none. */
export function declaresInput(fn: unknown): boolean {
  return marked(fn, INPUT_MARK)
}

/**
 * The backend function a stub the build wrote calls, or null for anything
 * else. Set by markHostAction() in formArgs.ts, which only the build's own
 * stubs import; the backend's rsc-host.json says whether that function is
 * guarded or public.
 */
export function hostTarget(fn: unknown): string | null {
  if (typeof fn !== 'function') return null

  const target = (fn as unknown as Record<symbol, unknown>)[HOST_MARK]

  return typeof target === 'string' ? target : null
}

/**
 * What a stranger gets from an action's checks: `passed` (they reached the
 * body), `refused` (turned away: a refusal, 401, 403, not found, a redirect)
 * or `errored` (a check threw something that is not a refusal, so it cannot
 * be told which). A crash is not a refusal.
 */
export type ProbeOutcome = 'passed' | 'refused' | 'errored'

/**
 * Run a client-built action's middleware as the request in scope, with no
 * input and no arguments, and never its body. Null for an action no client
 * built: there are no checks here to run.
 */
export function probeAction(fn: unknown): Promise<ProbeOutcome> | null {
  if (typeof fn !== 'function') return null

  const probe = (fn as unknown as Record<symbol, unknown>)[PROBE_MARK]

  return typeof probe === 'function' ? (probe as () => Promise<ProbeOutcome>)() : null
}

export class ActionValidationError extends Error {
  public readonly errors: Record<string, string[]>

  constructor(errors: Record<string, string[]>) {
    super('Validation failed')
    this.name = 'ActionValidationError'
    this.errors = errors
    ;(this as unknown as Record<symbol, boolean>)[VALIDATION_MARK] = true
  }
}

/** Whether this is a refusal, whichever copy of the class built it. */
export function isActionValidationError(error: unknown): error is ActionValidationError {
  return typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[VALIDATION_MARK] === true
}

/**
 * The field errors a handler may report, keyed by its own input's fields.
 *
 * `''` is the whole submission — for a refusal that is about no field in
 * particular, which is where the form already looks for one.
 */
export type FieldErrorsFor<Input> = Partial<
  Record<(Input extends object ? keyof Input & string : string) | '', string | string[]>
>

const REFUSAL_MARK = Symbol.for('@rsc-kit/core.action-refusal')

const HOST_RESULT = Symbol.for('@rsc-kit/core.host-result')

declare const hostBrand: unique symbol

/**
 * What a generated stub for a backend action resolves with: an ActionResult,
 * as an action built here answers, marked as the backend's. Its refusal is
 * the data the backend refused with, unchecked and so unknown.
 *
 * The mark is how a handler that returns one hands the backend's answer on
 * as its own - see fromHost().
 */
export interface HostResult<Data> extends ActionResult<Data, unknown> {
  readonly [hostBrand]: true
}

/**
 * Mark a stub's result with what the backend threw for it - a refusal, invalid
 * fields, turned away - or with true when it answered. Non-enumerable, so it
 * never reaches the browser: Flight writes only an object's own enumerable
 * keys.
 */
export function hostResult<Data>(result: ActionResult<Data, unknown>, thrown: unknown = true): HostResult<Data> {
  return Object.defineProperty(result, HOST_RESULT, { value: thrown }) as HostResult<Data>
}

/**
 * A handler's return, with a stub's result turned back into what it carried.
 *
 *     .handler(async ({ ctx }) => orders.cancel(ctx.order))
 *
 * returns the backend's answer as the action's own: its data as data, and the
 * refusal it carried thrown again, so the action answers { serverError } as it
 * would for a refusal of its own. Left alone it was { data: { serverError } },
 * a refusal reported as a success.
 */
function fromHost(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || !(HOST_RESULT in value)) return value

  const thrown = (value as Record<symbol, unknown>)[HOST_RESULT]

  if (thrown !== true) throw thrown

  return (value as ActionResult<unknown>).data
}

/**
 * What a handler's data is: a stub's result is the backend's data - see
 * fromHost() - and anything else is itself.
 */
export type Delivered<T> = T extends HostResult<infer Data> ? Data : T

/**
 * An action declining to do what it was asked, on purpose, with a message for
 * the person who asked and - optionally - data the page can act on: the
 * records blocking a delete, the plan a quota belongs to.
 *
 * Not a validation error: the input was fine, the state of things says no.
 * And not a failure: its message is meant to be seen, so it is never
 * replaced by `onError`'s "Something went wrong.". It arrives as the result's
 * `serverError`, which is where a form's `formError` already reads, and its
 * data as `refusal`.
 */
export class ActionRefusal extends Error {
  public readonly data: unknown
  /** The status a request that is not an action - a page, a form posted without javascript - answers with. */
  public readonly refusalStatus: number
  /** Seconds until asking again may succeed, sent as `Retry-After`. */
  public readonly retryAfter: number | undefined

  constructor(message: string, data?: unknown, status = 409, retryAfter?: number) {
    super(message)
    this.name = 'ActionRefusal'
    this.data = data
    this.refusalStatus = status
    this.retryAfter = retryAfter
    ;(this as unknown as Record<symbol, boolean>)[REFUSAL_MARK] = true
  }
}

/** Whether this is a refusal, whichever copy of the class built it. */
export function isActionRefusal(error: unknown): error is ActionRefusal {
  return typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[REFUSAL_MARK] === true
}

/**
 * Decline, with a message to show and optional data to act on. Throws.
 *
 *     if (attached.length) refuse('Still in use', { blockers: attached })
 *
 * From a handler, a middleware or anything they call. The data reaches the
 * page only when the action declares its shape with `.refusal(schema)`, and
 * only once it matches - see ActionResult.refusal. Inside a handler, the
 * `refuse` it is given is typed to that schema; this one takes anything.
 */
export function refuse(message: string, data?: unknown, options: RefuseOptions = {}): never {
  throw new ActionRefusal(message, data, options.status, options.retryAfter)
}

/**
 * How a refusal answers, beside its message.
 *
 * `status: 429` with `retryAfter` is a rate limit: the answer carries
 * `Retry-After`, and an action called from the browser answers 429 with
 * `Vary: X-RSC-Action`, so something in front that holds a client after a
 * 429 holds that action alone - every action posts to one url.
 */
export interface RefuseOptions {
  /** The status a page, a form posted without javascript or a 429'd action answers with. Default 409. */
  status?: number
  /** Seconds until asking again may succeed, sent as `Retry-After`. */
  retryAfter?: number
}

const LIMITED = Symbol.for('@rsc-kit/core.action-limited')

/**
 * The 429 an action's result was refused with, for the host to answer with:
 * its `Retry-After` in seconds, or null when the refusal gave none. Undefined
 * when the result is not a 429. Carried off the result rather than in it, so
 * nothing of it reaches the payload.
 */
export function limitOf(result: unknown): number | null | undefined {
  return typeof result === 'object' && result !== null
    ? (result as Record<symbol, number | null | undefined>)[LIMITED]
    : undefined
}

/**
 * Mark a result refused with a 429 as a rate limit, for the host to answer
 * with: an action of the app's own, or a backend's whose reply said 429 -
 * Laravel's throttle, Go's Refuse(429).
 */
export function limited<R extends object>(result: R, error: ActionRefusal): R {
  if (error.refusalStatus !== 429) return result

  return Object.defineProperty(result, LIMITED, { value: error.retryAfter ?? null })
}

/**
 * What `.check()` is given: the handler's arguments, and the fields the form
 * asked about - a wizard's step, a field just left. Its errors are kept to
 * those fields whatever it reports, so it may check the whole form.
 */
export interface CheckArgs<Input, Ctx, Args extends readonly unknown[] = []> {
  input: Input
  args: Args
  ctx: Ctx
  /** What `validate()` named, as the form spells them: `email`, `items.0.sku`, `items.*.sku`. */
  fields: string[]
  /** Fail with errors on this input's fields; throws, as the handler's does. */
  fieldErrors: (errors: FieldErrorsFor<Input>) => never
}

/**
 * What a handler is given.
 *
 * `fieldErrors` is here as well as exported on its own, and the one here is
 * the one to use: it is typed to this handler's input, so a field the schema
 * does not have is a type error rather than an error the form never shows.
 * The bare export takes any string, for the rare check that runs outside a
 * handler.
 */
export interface HandlerArgs<Input, Ctx, Refusal = never, Args extends readonly unknown[] = []> {
  input: Input
  /**
   * The bound arguments - `save.bind(null, team, id)` - as `.args(schema)`
   * parsed them. Empty without one: an action with no `.args()` is never
   * handed any.
   */
  args: Args
  ctx: Ctx
  /**
   * Decline, with a message and the data the action declared with
   * `.refusal(schema)`. Throws; write `return refuse(...)`, as with
   * fieldErrors.
   */
  refuse: [Refusal] extends [never]
    ? (message: string, data?: undefined, options?: RefuseOptions) => never
    : (message: string, data: Refusal, options?: RefuseOptions) => never
  /**
   * Fail with errors on this input's fields. Throws; nothing after it runs.
   *
   * Write `return fieldErrors(...)`. It throws either way, but TypeScript does
   * not treat a never-return as terminating when the callee is a destructured
   * binding — only a declaration or an explicitly annotated variable — so
   * without the return, a value checked on the line above is still possibly
   * undefined on the line below. The return is what lets the type narrow.
   */
  fieldErrors: (errors: FieldErrorsFor<Input>) => never
}

/**
 * Fail with field errors the form can show.
 *
 * For what a schema cannot know — a name already taken, a balance too low.
 * Throws, so the handler stops where it is; the action turns it into a
 * returned result on the way out.
 *
 * Untyped by field, because it has no handler to take the input from. Inside
 * one, use the `fieldErrors` the handler is given instead.
 */
export function fieldErrors(errors: Record<string, string[] | string>): never {
  const normalised: Record<string, string[]> = {}

  for (const [field, message] of Object.entries(errors)) {
    normalised[field] = Array.isArray(message) ? message : [message]
  }

  throw new ActionValidationError(normalised)
}

/**
 * What `next()` hands back, carrying what the step added.
 *
 * The context a middleware contributes cannot be inferred from the arguments
 * it passes to `next` — TypeScript infers from a function's return, not from a
 * call inside it. So `next` returns this, the middleware returns it, and the
 * addition is read off the middleware's own return type.
 */
export interface MiddlewareResult<Extra> {
  readonly ctx: Extra
  readonly value: unknown
}

/**
 * A step that runs before the handler.
 *
 * It calls `next` to continue, optionally adding to the context, and what it
 * adds shows up in the handler's types. Returning without calling `next` — or
 * throwing — stops the action, which is how a check refuses.
 */
export type ActionMiddleware<Ctx, Extra extends Record<string, unknown>, Input = unknown, Args = unknown> = (args: {
  ctx: Ctx
  /**
   * What `.input(schema)` parsed, so a check can depend on it: may this
   * person touch the record they named? Validation runs before any
   * middleware. Undefined when the action declares no input, and when the
   * action is being probed (see `probeAction`): a check that reads it must
   * refuse what it does not have.
   */
  input: Input | undefined
  /** What `.args(schema)` parsed, the same way. */
  args: Args | undefined
  next: <E extends Record<string, unknown> = Record<string, never>>(opts?: { ctx?: E }) => Promise<MiddlewareResult<E>>
}) => Promise<MiddlewareResult<Extra>>

type Output<S> = S extends StandardSchemaV1<unknown, infer O> ? O : never

/** What a caller may pass, before the schema parses it. */
type InputOf<S> = S extends StandardSchemaV1<infer I, unknown> ? I : unknown

/** @internal The brand of NoInput; exported so a declaration that names a client can say it. */
export declare const NO_INPUT: unique symbol

/**
 * What a builder with no `.input()` takes: nothing. Its own type, so a schema
 * whose input type is `unknown` - a hand-written Standard Schema - is still a
 * schema, and still takes what it checks.
 */
export type NoInput = typeof NO_INPUT

/**
 * A built action, as its callers see it: the bound arguments `.args()`
 * declared, then the input.
 *
 * Typed from the schema's input when there is one, so a call with the wrong
 * shape fails the typecheck rather than the validation - and FormData beside
 * it, which is how a form calls the same action. Without a schema, nothing
 * but the FormData a form always posts, which the action does not receive:
 * what no schema checked is never delivered.
 */
export type Action<Raw, Data, Refusal = never, RawArgs extends readonly unknown[] = []> = [Raw] extends [NoInput]
  ? (...args: [...RawArgs, form?: FormData]) => Promise<ActionResult<Data, Refusal>>
  : undefined extends Raw
    ? (...args: [...RawArgs, input?: Raw | FormData]) => Promise<ActionResult<Data, Refusal>>
    : (...args: [...RawArgs, input: Raw | FormData]) => Promise<ActionResult<Data, Refusal>>

/**
 * What `.query()` returns: the same three cases as an action, without the
 * FormData a form posts. A query is read with arguments, so a key the schema
 * does not have fails the typecheck rather than the read - it was
 * `(input?: unknown)`, and `getLogs({ team: 1, nonsense: true })` compiled.
 */
export type Query<Raw, Data, RawArgs extends readonly unknown[] = []> = [Raw] extends [NoInput]
  ? (...args: RawArgs) => Promise<Data>
  : undefined extends Raw
    ? (...args: [...RawArgs, input?: Raw]) => Promise<Data>
    : (...args: [...RawArgs, input: Raw]) => Promise<Data>

export interface ActionBuilder<
  Ctx extends Record<string, unknown>,
  Input,
  Raw = NoInput,
  Refusal = never,
  Args extends readonly unknown[] = [],
  RawArgs extends readonly unknown[] = [],
> {
  /**
   * Add a step, and whatever context it contributes. An action built from a
   * client with at least one step is `guarded`: something checks who is
   * calling before the body runs.
   */
  use<Extra extends Record<string, unknown> = Record<string, never>>(
    middleware: (args: {
      ctx: Ctx
      input: Input | undefined
      args: Args | undefined
      next: <E extends Record<string, unknown> = Record<string, never>>(opts?: {
        ctx?: E
      }) => Promise<MiddlewareResult<E>>
    }) => Promise<MiddlewareResult<Extra>>,
  ): ActionBuilder<Ctx & Extra, Input, Raw, Refusal, Args, RawArgs>
  /**
   * Declare that anyone may call what this builds - a sign-up, a newsletter,
   * a public search. Every action is `guarded` or `public`; one that is
   * neither does not build. The build lists every public action, and so does
   * `createTestApp().actions()`.
   */
  public(): ActionBuilder<Ctx, Input, Raw, Refusal, Args, RawArgs>
  /** Parse and check what the caller sent. The handler's `input` follows. */
  input<S extends StandardSchemaV1>(schema: S): ActionBuilder<Ctx, Output<S>, InputOf<S>, Refusal, Args, RawArgs>
  /**
   * Parse and check the bound arguments - what `action.bind(null, team, id)`
   * fixes before the input. A tuple schema: `z.tuple([z.string(), z.number()])`.
   * The handler's `args` follows. They arrive from the browser like the
   * input, so they are checked like it; an action without `.args()` that is
   * called with any is refused.
   */
  args<S extends StandardSchemaV1>(
    schema: S,
  ): ActionBuilder<
    Ctx,
    Input,
    Raw,
    Refusal,
    Output<S> extends readonly unknown[] ? Output<S> : never,
    InputOf<S> extends readonly unknown[] ? InputOf<S> : never
  >
  /**
   * The shape of what a refusal may carry - see `refuse()`. The page gets
   * `result.refusal` typed from it, and only data that matches it: data that
   * does not is a bug in the server, answered as one.
   */
  refusal<S extends StandardSchemaV1>(schema: S): ActionBuilder<Ctx, Input, Raw, Output<S>, Args, RawArgs>
  /**
   * How a check is answered, for an action whose input its body checks: a
   * form posted whole with `.input(formData)`, its schema known only once the
   * bound arguments say which. When `validate()` - or a precognitive form's
   * blur - asks, the guards run, then this, and never the handler. Report
   * with `fieldErrors`; returning is passing. Without it a check passes
   * whatever its fields hold, since `formData` accepts any form.
   *
   *     .input(formData)
   *     .check(async ({ input, args: [kind] }) => {
   *       const errors = validate(kind, input)
   *       if (errors) return fieldErrors(errors)
   *     })
   *     .handler(async ({ input, args: [kind] }) => save(kind, input))
   *
   * It must not write: a check is a question, asked on every step.
   */
  check(
    fn: (args: CheckArgs<Input, Ctx, Args>) => Promise<void> | void,
  ): ActionBuilder<Ctx, Input, Raw, Refusal, Args, RawArgs>
  /**
   * The body.
   *
   * What the caller gets is always the result object: `data`, or a
   * refusal, or - when the action redirected - `redirected`, set by the
   * client once the navigation is under way. Always an object, so a caller
   * reading `result.validationErrors` after a redirect reads undefined and
   * not a TypeError inside a transition, which unmounts the root.
   */
  handler<Data>(
    fn: (args: HandlerArgs<Input, Ctx, Refusal, Args>) => Promise<Data> | Data,
  ): Action<Raw, Delivered<Data>, Refusal, RawArgs>
  /**
   * The body of a READ, sharing this client's middleware and schema.
   *
   *     export const getPosts = client.input(filter).query(async ({ input, ctx }) =>
   *       db.posts(ctx.user.id, input))
   *
   * The same builder as `handler`, and deliberately so: an app configures its
   * auth check and its error reporting once, and both a mutation and a read go
   * through them.
   *
   * It fails differently, though, and that is not an oversight. An action
   * RETURNS its failures because React serialises a rejection opaquely. A query
   * is handed to a cache library as a fetcher, and every one of them reports
   * failure by rejection — so this returns the data directly and throws, and
   * the endpoint carries the message across for it.
   */
  query<Data>(
    fn: (args: { input: Input; args: Args; ctx: Ctx }) => Promise<Data> | Data,
    options?: QueryOptions,
  ): Query<Raw, Delivered<Data>, RawArgs>
}

export interface ActionClientOptions {
  /**
   * What the browser is told when something unexpected throws.
   *
   * Everything reaching here is a bug or an outage, and its message may say
   * more than a stranger should see — a query, a path, a host. Returning a
   * fixed string is the safe default; return the message only for errors you
   * raised deliberately.
   */
  onError?: (error: unknown) => string
}

const GENERIC = 'Something went wrong.'

/**
 * Whether the backend turned this caller away: not signed in, not allowed, or
 * nothing there for them. Each carries a message written for the person.
 */
function turnedAway(error: unknown): error is Error {
  return turnedAwayStatus(error) !== null
}

/**
 * The status the backend turned this caller away with - 401, 403 or 404 - or
 * null for anything else.
 *
 * The action endpoint answers a plain function's throw with it, as it answers
 * a refusal: the stub the build writes for a backend action is a plain
 * function, and a record the platform could not find reached the dashboard as
 * a 500 and "Something went wrong.", where createActionClient showed the
 * backend's message.
 */
export function turnedAwayStatus(error: unknown): 401 | 403 | 404 | null {
  if (error instanceof ServerAuthenticationError) return 401
  if (error instanceof ServerAuthorizationError) return 403
  if (isNotFoundSignal(error)) return 404

  return null
}

/**
 * FormData in, a plain object out — what a schema expects to be handed.
 *
 * The form's own decoder, so the object validated here is the object the
 * browser validated. This had a flat decoder of its own: `items[0].name`
 * stayed a key spelled exactly that, `<Form>` had already parsed it into an
 * array, and a nested form passed in the browser and failed on the server
 * with the fields it named gone.
 */
const fromFormData = (body: FormData, schema: unknown): Record<string, unknown> => decodeFormData(body, schema)

const WHOLE_FORM = Symbol.for('@rsc-kit/core.action-whole-form')

/**
 * The input is the posted form itself, unread: `.input(formData)`, for a
 * handler that parses its own fields - files, repeated blocks, names a
 * schema cannot describe. Anything else is refused, as any schema refuses
 * what does not fit, so the handler is never handed what nobody checked was
 * a form; what is in it is the handler's to check.
 */
export const formData: StandardSchemaV1<FormData, FormData> = Object.defineProperty(
  {
    '~standard': {
      version: 1 as const,
      vendor: 'rsc-kit',
      validate: (value: unknown) =>
        value instanceof FormData ? { value } : { issues: [{ message: 'Expected the form a <form> posts.' }] },
    },
  },
  WHOLE_FORM,
  { value: true },
)

export function createActionClient(options: ActionClientOptions = {}): ActionBuilder<Record<never, never>, undefined> {
  const report = options.onError ?? (() => GENERIC)

  interface Built {
    middlewares: ActionMiddleware<never, never>[]
    schema: StandardSchemaV1 | null
    refusalSchema: StandardSchemaV1 | null
    argsSchema: StandardSchemaV1 | null
    isPublic: boolean
    checker: ((args: CheckArgs<never, never, never>) => unknown) | null
  }

  function build<Ctx extends Record<string, unknown>, Input>(built: Built): ActionBuilder<Ctx, Input> {
    const { middlewares, schema, refusalSchema, argsSchema, isPublic, checker } = built

    /**
     * The call as the caller made it - `(...bound, input)` - split into its
     * two parts. With `.input()`, the last argument is the input. Without
     * one, a trailing FormData is the form a <form> always posts, and is
     * dropped: what no schema checked is never delivered.
     */
    const split = (raw: unknown[]): { bound: unknown[]; input: unknown } => {
      const bound = [...raw]
      let input: unknown

      if (schema) {
        input = bound.pop()
      } else if (bound[bound.length - 1] instanceof FormData) {
        bound.pop()
      }

      // `action()` and `action(undefined)` are the same call.
      while (bound.length > 0 && bound[bound.length - 1] === undefined) bound.pop()

      if (bound.length > 0 && !argsSchema) {
        throw new ActionMisuse(
          'An action was called with arguments it does not declare. Declare them with .input(schema) - what the ' +
            'caller sends - or .args(schema) - what .bind() fixes - or send none.',
        )
      }

      return { bound, input }
    }

    /**
     * Run the middleware, outermost first, then `end` with the context they
     * built. The checks a probe runs alone, and the run a call makes.
     */
    const chain = async (args: unknown, input: unknown, end: (ctx: Ctx) => Promise<unknown>): Promise<unknown> => {
      // Composed inside-out so the first `use` is the outermost — it sees the
      // others run, which is what makes timing and cleanup possible rather
      // than only checks.
      let ctx = {} as Ctx
      let index = 0

      const run = async (): Promise<unknown> => {
        const middleware = middlewares[index++]

        if (!middleware) return await end(ctx)

        let continued = false

        const result = await (middleware as unknown as ActionMiddleware<Ctx, Record<string, unknown>>)({
          ctx,
          args,
          input,
          next: (async (opts?: { ctx?: Record<string, unknown> }) => {
            continued = true
            ctx = { ...ctx, ...(opts?.ctx ?? {}) } as Ctx

            return { ctx, value: await run() }
          }) as never,
        })

        // Silence is not refusal. A middleware that neither called next() nor
        // threw has done nothing, and guessing which it meant turns a
        // forgotten `return` into a check that quietly passes.
        if (!continued) {
          throw new ActionMisuse(
            'A middleware returned without calling next(). Call it to continue, or throw to refuse.',
          )
        }

        return (result as { value?: unknown })?.value
      }

      return await run()
    }

    /**
     * Validate, run the chain, call the body.
     *
     * Shared by both terminals, which is the point of putting a read on this
     * builder at all: one set of middleware, one schema, one place the auth
     * check lives. Refusals leave by throwing, and each terminal decides what
     * that should look like from the outside.
     */
    const pipeline = async (raw: unknown[], fn: (args: HandlerArgs<never, never>) => unknown): Promise<unknown> => {
      const { bound, input: rawInput } = split(raw)
      const value =
        rawInput instanceof FormData && !(schema && WHOLE_FORM in (schema as object))
          ? fromFormData(rawInput, schema)
          : rawInput

      let parsedArgs: unknown[] = []

      if (argsSchema) {
        const checked = await argsSchema['~standard'].validate(bound)

        // Not a field the visitor filled in: bound arguments are the page's,
        // and one that does not fit is a page out of date or a hand-made
        // request. Said once, for the whole form.
        if (checked.issues) {
          throw new ActionValidationError({ '': checked.issues.map((issue) => issue.message) })
        }

        parsedArgs = checked.value as unknown[]
      }

      if (schema) {
        const invalid = await validateWith(schema, value)

        if (invalid) throw new ActionValidationError(invalid)
      }

      const parsed = schema ? ((await schema['~standard'].validate(value)).value as Input) : (undefined as Input)

      return await chain(argsSchema ? parsedArgs : undefined, schema ? parsed : undefined, async (ctx) => {
        // Checked, not run: the input passed and every middleware let it
        // through, which is the whole answer a check wants - unless the body
        // is what checks the input, and the action said how to ask it.
        if (checkingOnly()) {
          if (checker) {
            await checker({
              input: parsed as never,
              args: parsedArgs as never,
              ctx: ctx as never,
              fields: checkedFields(),
              fieldErrors: fieldErrors as never,
            })
          }

          return undefined
        }

        return await fn({
          input: parsed as never,
          args: parsedArgs as never,
          ctx: ctx as never,
          // The same function as the export; the type on the way in is what
          // is different, and the type is the handler's input.
          fieldErrors: fieldErrors as never,
          refuse: refuse as never,
        })
      })
    }

    /**
     * The checks alone, as whoever the request in scope is, with no input and
     * no arguments, and never the body - see probeAction().
     */
    const probe = async (): Promise<ProbeOutcome> => {
      try {
        await chain(undefined, undefined, async () => undefined)

        return 'passed'
      } catch (error) {
        if (error instanceof ActionMisuse) return 'errored'

        return isActionRefusal(error) || isRedirectSignal(error) || turnedAway(error) || isActionValidationError(error)
          ? 'refused'
          : 'errored'
      }
    }

    /** What every function this builder makes carries - see ActionStanding. */
    const declare = <F extends Function>(fn: F): F => {
      markClientBuilt(fn)

      if (isPublic) Object.defineProperty(fn, PUBLIC_MARK, { value: true })
      else if (middlewares.length > 0) Object.defineProperty(fn, GUARDED_MARK, { value: true })

      if (argsSchema) Object.defineProperty(fn, ARGS_MARK, { value: true })
      if (schema) Object.defineProperty(fn, INPUT_MARK, { value: true })

      Object.defineProperty(fn, PROBE_MARK, { value: probe })

      return fn
    }

    /**
     * A refusal as the page gets it: its message, always - it was written to
     * be seen - and its data only once the declared schema has checked it.
     * Data with no schema to check it, or that fails the schema, never
     * reaches the browser: the first is said in the server's log, the second
     * is a bug in the server, returned as the error each terminal reports.
     */
    const refusalResult = async (error: ActionRefusal): Promise<ActionResult<never, unknown> | Error> => {
      if (error.data === undefined) return { serverError: error.message }

      if (!refusalSchema) {
        console.error(
          `[rsc-kit] An action refused with data, and declares no .refusal(schema) for it - the message was sent, the data was not: ${error.message}`,
        )

        return { serverError: error.message }
      }

      const checked = await refusalSchema['~standard'].validate(error.data)

      if (checked.issues) {
        return new Error(
          `An action refused with data its .refusal(schema) does not accept: ${checked.issues.map((issue) => issue.message).join('; ')}`,
        )
      }

      return { serverError: error.message, refusal: checked.value }
    }

    return {
      use(middleware) {
        return build({ ...built, middlewares: [...middlewares, middleware as never] }) as never
      },
      public() {
        return build({ ...built, isPublic: true }) as never
      },
      input(next) {
        return build({ ...built, schema: next }) as never
      },
      args(next) {
        return build({ ...built, argsSchema: next }) as never
      },
      refusal(next) {
        return build({ ...built, refusalSchema: next }) as never
      },
      check(fn) {
        return build({ ...built, checker: fn as never }) as never
      },
      handler(fn) {
        // Delivered is what fromHost() does to the body's return: a stub's
        // result is the backend's data, anything else passes through.
        const action = declare(async (...raw: unknown[]) => {
          try {
            return { data: fromHost(await pipeline(raw, fn)) as Awaited<ReturnType<typeof fn>> }
          } catch (error) {
            // Past onError deliberately — see ActionMisuse.
            if (error instanceof ActionMisuse) throw error

            // A redirect is an instruction, not a failure: it has to reach
            // the host, which answers the action with the destination. Caught
            // here it became { serverError: 'Something went wrong.' } - a
            // login that succeeded and then showed an error.
            if (isRedirectSignal(error)) throw error

            if (isActionValidationError(error)) {
              return { validationErrors: error.errors }
            }

            if (isActionRefusal(error)) {
              const refused = await refusalResult(error)

              return limited(
                refused instanceof Error ? { serverError: report(refused) } : refused,
                error,
              ) as ActionResult<never>
            }

            // Turned away by the backend - not signed in, not allowed, no such
            // record - is an answer too, and its message is meant to be seen.
            // Not rethrown as a redirect is: the action endpoint answers a
            // throw with a 500, and the form would show nothing at all.
            if (turnedAway(error)) return { serverError: error.message }

            return { serverError: report(error) }
          }
        })

        if (schema) Object.defineProperty(action, CHECKS_MARK, { value: true })

        return action as never
      },
      query(fn, options) {
        const read = async (...raw: unknown[]) => {
          try {
            return fromHost(await pipeline(raw, fn))
          } catch (error) {
            if (error instanceof ActionMisuse) throw error
            if (isRedirectSignal(error)) throw error

            // Left as they are, as a redirect is. A page that reads through a
            // query answers 401, 403 or its not-found page, as it does calling
            // the backend directly; the read endpoint answers the same statuses.
            if (turnedAway(error)) throw error

            // Thrown, not returned. A cache library reports failure by
            // rejection, so a query that answered with an error-shaped object
            // would look like a successful read of something odd.
            if (isActionValidationError(error)) {
              throw new QueryValidationError(error.errors)
            }

            // Its own message, as an action's is, and its checked data on
            // the error for a fetcher that wants it.
            if (isActionRefusal(error)) {
              const refused = await refusalResult(error)

              if (refused instanceof Error) throw new Error(report(refused))

              throw Object.assign(new Error(refused.serverError), {
                refusal: refused.refusal,
                refusalStatus: error.refusalStatus,
              })
            }

            throw new Error(report(error))
          }
        }

        return declare(markQuery(read, options)) as never
      },
    }
  }

  return build({ middlewares: [], schema: null, refusalSchema: null, argsSchema: null, isPublic: false, checker: null })
}

// A declared action is a form's action: `<form action={save}>`, `formAction`
// on a button. React types one as returning nothing, and these return what
// happened - which React ignores, and a caller awaiting it reads. Only this
// shape is added: a function returning anything else is still refused, and
// one with bound arguments is still refused until they are bound.
declare module 'react' {
  interface DO_NOT_USE_OR_YOU_WILL_BE_FIRED_EXPERIMENTAL_FORM_ACTIONS {
    rscKitAction: (formData: FormData) => Promise<ActionResult<unknown, unknown>>
  }
}
