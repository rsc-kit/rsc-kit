// Reads from the server, over GET, without an endpoint to write.
//
//     // listings.ts
//     "use server"
//     import { open } from './client'   // createActionClient().public()
//
//     export const getListings = open.input(filters).query(async ({ input }) =>
//       listingService.getFiltered(input))
//
// Declared on an action client, as every action is: a read is reachable by
// anyone who can reach the server, so it is guarded or public like one, and
// its arguments are checked like an action's input. This module is the mark
// the GET endpoint reads; there is no bare query() any more.
//
// A server function is a POST, and a POST is cacheable by nothing: not an HTTP
// cache, not a CDN, not the service worker this package generates. Routing
// reads through one makes every dynamic read the single thing that cannot
// survive without a network. That is the whole reason this exists alongside
// actions rather than on top of them.
//
// The module still carries "use server", because that is what registers the
// function and gives it an id — this does not invent a second registry. What
// it adds is a mark saying the function is a READ, which the GET endpoint
// checks before invoking anything. Without that check, `?_rsc_query=…`
// would run any registered action over GET, which is the classic
// a-crawler-emptied-the-database bug.

import { isNotFoundSignal } from './notFound.js'
import type { StandardSchemaV1 } from './js/standardSchema.js'
import type { McpTool } from './mcp.js'

/**
 * Marks a function as safe to invoke over GET.
 *
 * A property rather than a WeakSet or `instanceof`, for the reason this
 * project keeps meeting: an app's server functions are bundled separately from
 * the engine, so each side gets its own copy of this module. Anything holding
 * identity across that seam — a set, a class — is simply empty on the other
 * side, and every query would answer "not a query" with nothing logged.
 *
 * Symbol.for, so both copies agree on the key as well as the value.
 */
const QUERY_MARK = Symbol.for('@rsc-kit/core.query')
const QUERY_OPTIONS = Symbol.for('@rsc-kit/core.query-options')
const QUERY_INPUT = Symbol.for('@rsc-kit/core.query-input')

/** How the answer may be stored. Conservative by default — see `QueryOptions`. */
export interface QueryOptions {
  /**
   * What `Cache-Control` the answer carries.
   *
   * The default is `private, no-store`, and it is deliberately the safe one: a
   * query may read the session, and a cacheable answer to a personal read is
   * how one visitor is served another's data. Widen it per query, once you
   * have looked at what that query returns.
   *
   * `'private'` lets the visitor's own browser and service worker keep it and
   * nothing else. `'public'` lets a CDN keep it, and is only ever right for a
   * read whose answer does not depend on who is asking.
   */
  cache?: 'no-store' | 'private' | 'public'
  /** Seconds the answer stays fresh. Ignored when `cache` is `'no-store'`. */
  maxAge?: number
  /**
   * Offer this read as a tool at `/mcp`, when `rscKit({ mcp })` is on. It
   * runs behind this client's own steps, as whoever called.
   */
  mcp?: McpTool
}

/**
 * Mark a function a read, without wrapping it again.
 *
 * For the builder, `createActionClient().query()`, which has assembled the
 * function it registers.
 */
export function markQuery<F extends (...args: never[]) => unknown>(
  fn: F,
  options: QueryOptions = {},
  input: StandardSchemaV1 | null = null,
): F {
  // Non-enumerable, so the mark does not show up in anything that walks the
  // function's own keys — a bundler's export analysis, a test's snapshot.
  Object.defineProperty(fn, QUERY_MARK, { value: true })
  Object.defineProperty(fn, QUERY_OPTIONS, { value: options })
  Object.defineProperty(fn, QUERY_INPUT, { value: input })

  return fn
}

/**
 * A refusal a query can send back with its fields intact.
 *
 * Thrown rather than returned, because a query is handed to a cache library as
 * a fetcher and every one of them reports failure by rejection. The endpoint
 * turns this into a 422 so the message and the fields survive the boundary —
 * React strips a thrown error's message in production, which is the reason an
 * ACTION returns its failures instead.
 */
export class QueryValidationError extends Error {
  public readonly errors: Record<string, string[]>

  constructor(errors: Record<string, string[]>) {
    super('Validation failed')
    this.name = 'QueryValidationError'
    this.errors = errors
    ;(this as unknown as Record<symbol, boolean>)[VALIDATION_MARK] = true
  }
}

/** Whether this is a query refusal, whichever copy of the class built it. */
export function isQueryValidationError(error: unknown): error is QueryValidationError {
  return typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[VALIDATION_MARK] === true
}

/**
 * Marks a refusal so it survives a bundle seam.
 *
 * Symbol.for for the same reason the query mark is: an app's functions are
 * bundled apart from the engine, so each side gets its own copy of this class
 * and `instanceof` is simply false between them.
 */
const VALIDATION_MARK = Symbol.for('@rsc-kit/core.query-validation')

/** Whether this function was declared with `query()`, whichever copy declared it. */
export function isQuery(fn: unknown): boolean {
  return typeof fn === 'function' && (fn as unknown as Record<symbol, unknown>)[QUERY_MARK] === true
}

/** What the query asked for, or the safe default when it asked for nothing. */
export function queryOptions(fn: unknown): QueryOptions {
  if (typeof fn !== 'function') return {}

  return ((fn as unknown as Record<symbol, unknown>)[QUERY_OPTIONS] as QueryOptions) ?? {}
}

/** The schema the query checks its input with, or null when it takes none. */
export function queryInput(fn: unknown): StandardSchemaV1 | null {
  if (typeof fn !== 'function') return null

  return ((fn as unknown as Record<symbol, unknown>)[QUERY_INPUT] as StandardSchemaV1) ?? null
}

/** The `Cache-Control` a query's answer goes out with. */
export function queryCacheControl(fn: unknown): string {
  const { cache = 'no-store', maxAge } = queryOptions(fn)

  if (cache === 'no-store') return 'private, no-store'

  const age = typeof maxAge === 'number' && maxAge > 0 ? Math.floor(maxAge) : 0

  // must-revalidate at zero rather than omitting max-age: with no directive at
  // all, whether an intermediary keeps it comes down to that intermediary's
  // heuristics, and this package does not leave that to chance in either
  // direction.
  return age > 0 ? `${cache}, max-age=${age}` : `${cache}, max-age=0, must-revalidate`
}

/**
 * The status and message a read that was turned away answers with, or null
 * when it failed.
 *
 * Nothing there, or a refusal given a status of its own - 401 signed
 * out, 403 not allowed, 429 wait - each message was written to be seen, and as a 500 it
 * was "Query failed.", with a fetcher unable to tell a 429 that says wait
 * from a broken server. Matched by mark and status, never by class: the query
 * was bundled apart from the engine.
 */
export function queryRefusal(error: unknown): { status: number; message: string; refusal?: unknown } | null {
  if (!(error instanceof Error)) return null

  const { message, refusalStatus, refusal } = error as Error & { refusalStatus?: unknown; refusal?: unknown }

  if (isNotFoundSignal(error)) return { status: 404, message }
  if (typeof refusalStatus !== 'number' || refusalStatus < 400 || refusalStatus > 599) return null

  return refusal === undefined ? { status: refusalStatus, message } : { status: refusalStatus, message, refusal }
}
