'use server'

// What a <Form> posts to before it has a runtime.
//
// React seats the answer to a form posted without javascript into the form
// that posted it - through useActionState, which hands the action a
// (previousState, formData) pair. A Form's action takes the FormData alone,
// and every action written against the guide does; so the form is registered
// with this, bound to its real action, and this is the pair-shaped function
// React calls. The action is a server reference travelling as a bound
// argument, decoded back to itself on the way in.
//
// The engine's, not the app's: neither guarded nor public, because it does
// nothing but forward to the action bound to it, which is checked in its turn
// - the endpoint only runs one the build registered and declared.

import { limitedAs } from './actionLimit.js'
import { engineAction } from './engineAction.js'

/**
 * The answer a form posted without javascript is seated with: what the action
 * resolved with, and - when it refused - what was typed, so the page rendered
 * after it shows the visitor's fields rather than empty ones. React's own
 * pattern for a form's state: the action hands the values back, the fields
 * start from them. Wrapped rather than the bare result, so the form tells a
 * post that happened from the null it starts with, whatever the action
 * resolved with.
 */
export interface PostedAnswer {
  posted: true
  result: unknown
  /** What was typed, on a refusal: text only, and never a password. */
  kept?: [string, string][]
}

// Never handed back to a refused post: a password echoed into the html of the page after it is one more place it is.
const NEVER_KEPT = /password/i

function refused(result: unknown): boolean {
  if (typeof result !== 'object' || result === null) return false
  const { validationErrors, serverError } = result as { validationErrors?: unknown; serverError?: unknown }

  return validationErrors !== undefined || serverError !== undefined
}

function keptFields(formData: FormData): [string, string][] {
  const kept: [string, string][] = []

  for (const [name, value] of formData) {
    // A file cannot go back into an input, and React's own entries are not the form's.
    if (typeof value !== 'string' || name.startsWith('$ACTION') || NEVER_KEPT.test(name)) continue
    kept.push([name, value])
  }

  return kept
}

export const submitForm = engineAction(async function submitForm(
  action: (formData: FormData) => Promise<unknown>,
  _previous: unknown,
  formData: FormData,
): Promise<PostedAnswer> {
  const result = await action(formData)

  // A 429 stays one: the host reads the limit off what this returns, not off the result inside it.
  return limitedAs(
    refused(result) ? { posted: true, result, kept: keptFields(formData) } : { posted: true, result },
    result,
  )
})
