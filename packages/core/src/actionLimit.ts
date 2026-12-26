// Which of an action's results are 429 refusals, for the host to answer with.
// Kept beside the result and not on it: React warns in development about an
// object with a symbol on it, on every one sent. Its own module: formSubmit.ts carries it too, and a client component
// reaches that file - action.ts would bring the request scope with it.

const LIMITED = Symbol.for('@rsc-kit/core.action-limited')

// One map for every copy of this module: the host's and the app's bundles each have one.
const limits = ((globalThis as Record<symbol, unknown>)[LIMITED] ??= new WeakMap()) as WeakMap<object, number | null>

/** Note a result as refused with a 429, and its `Retry-After` in seconds, or null when the refusal gave none. */
export function markLimited<R extends object>(result: R, retryAfter: number | null): R {
  limits.set(result, retryAfter)

  return result
}

/** The `Retry-After` of a result refused with a 429, null when it gave none, and undefined when it is no such result. */
export function limitOf(result: unknown): number | null | undefined {
  return typeof result === 'object' && result !== null ? limits.get(result) : undefined
}

/**
 * The same mark on what wraps a result: the answer a <Form> posted without
 * javascript is seated with holds the action's result inside it, and the host
 * reads the outside one. Without this a rate-limited form post answered 200.
 */
export function limitedAs<R extends object>(wrapper: R, result: unknown): R {
  const limit = limitOf(result)

  return limit === undefined ? wrapper : markLimited(wrapper, limit)
}

/** On a client's step that counts calls and checks nobody: see rateLimited(). */
export const COUNTS_ONLY = Symbol.for('@rsc-kit/core.action-counts-only')
