// The mark a 429 refusal leaves on an action's result, for the host to answer
// with. Its own module: formSubmit.ts carries it too, and a client component
// reaches that file - action.ts would bring the request scope with it.

export const LIMITED = Symbol.for('@rsc-kit/core.action-limited')

/**
 * The same mark on what wraps a result: the answer a <Form> posted without
 * javascript is seated with holds the action's result inside it, and the host
 * reads the outside one. Without this a rate-limited form post answered 200.
 */
export function limitedAs<R extends object>(wrapper: R, result: unknown): R {
  const limit =
    typeof result === 'object' && result !== null
      ? (result as Record<symbol, number | null | undefined>)[LIMITED]
      : undefined

  return limit === undefined ? wrapper : Object.defineProperty(wrapper, LIMITED, { value: limit })
}

/** On a client's step that counts calls and checks nobody: see rateLimited(). */
export const COUNTS_ONLY = Symbol.for('@rsc-kit/core.action-counts-only')
