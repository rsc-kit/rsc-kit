import {
  hostResult,
  isActionRefusal,
  limited,
  isActionValidationError,
  turnedAwayStatus,
  type HostResult,
} from './action.js'
import { coerceToSchema, formDataToObject } from './js/formEncoding.js'

/**
 * A form posted to a backend action. React hands the action a FormData; on
 * the wire to the backend it is JSON, and JSON.stringify of a FormData is {} -
 * so a form posting straight to a backend action used to send nothing. Its
 * fields become one object, read the way `<Form>` reads them for a schema:
 * `address[city]` and `items[0].qty` nest, `tags[]` is a list, and each value
 * is typed by the parameter the backend described - numbers and booleans
 * coerced, a repeated name a list.
 *
 * What cannot be the type it should be is sent as it was typed. `"abc"` for
 * an integer used to become NaN, which JSON writes as null, and a nullable
 * column was saved empty where the backend should have refused the form.
 *
 * One copy, imported by every module the build writes under server-actions/.
 */
export function formArgs(args: unknown[], schemas: (Record<string, any> | null)[]): unknown[] {
  // The form is the last argument, and it fills the parameter it lands on: the
  // first when the action takes nothing before it, the one after the team when
  // that was bound with stub.bind(null, team).
  const at = args.length - 1

  if (at < 0 || !(args[at] instanceof FormData)) return args

  const fields = new FormData()

  for (const [key, value] of (args[at] as FormData).entries()) {
    // React's own fields for a form action are not the form's, and a file has
    // no place in JSON.
    if (!key.startsWith('$ACTION_') && typeof value === 'string') fields.append(key, value)
  }

  const schema = schemas[at] ?? null
  const out = formDataToObject(fields)

  if (!schema) return [...args.slice(0, at), out]

  // Blank is null for a number, where a schema-validated form drops it: the
  // backend's parameter is there to be filled, and null is what it was sent
  // before.
  const blank = (value: unknown, prop: Record<string, any> | undefined): unknown =>
    value === '' && (prop?.type === 'integer' || prop?.type === 'number') ? null : undefined

  const typed: Record<string, unknown> = { ...out }

  for (const [key, prop] of Object.entries((schema.properties ?? {}) as Record<string, any>)) {
    const empty = blank(typed[key], prop)

    if (empty !== undefined) {
      typed[key] = empty
      continue
    }

    // Absent stays absent, except a checkbox: unchecked sends nothing, and
    // that is false, not missing.
    if (!(key in typed) && prop?.type !== 'boolean') continue

    typed[key] = coerceToSchema(typed[key], prop)
  }

  return [...args.slice(0, at), typed]
}

/**
 * Mark a stub the build wrote for a backend action, with the backend function
 * it calls. Its checks run there - Laravel's guards, Go's - and the backend
 * says in rsc-host.json whether it is guarded or public (action.ts,
 * ActionStanding). Here, not on @rsc-kit/core/action, because only the
 * build's stubs import this module: an app's own function is not a backend's.
 */
export function markHostAction<F extends Function>(fn: F, target: string): F {
  Object.defineProperty(fn, Symbol.for('@rsc-kit/core.action-host'), { value: target })

  return fn
}

/**
 * The body of every stub the build writes for a backend action: the call to
 * the backend, answered as an action built on createActionClient() answers.
 *
 * The backend's value is the result's data. What it refused with - a refusal
 * (Rsc::refuse, abort(429, ...), Refuse(503, ...)), invalid fields, not signed
 * in, not allowed, not found - is the result's serverError or
 * validationErrors, each message written for the person asking. Anything else
 * is a failure, and a redirect is an instruction: both are thrown on.
 *
 * A refusal's data (Rsc::refuse('Still in use', $data), RefuseWith) is the
 * result's refusal, as the backend wrote it. It is not checked against a
 * schema - a stub has no .refusal() - any more than the backend's value is:
 * the backend chose to send both. Typed unknown, for the caller to narrow.
 */
export async function hostAction(
  global: string,
  target: string,
  args: unknown[],
  schemas: (Record<string, any> | null)[],
): Promise<HostResult<unknown>> {
  try {
    const call = (globalThis as unknown as Record<string, (name: string, ...a: unknown[]) => Promise<unknown>>)[global]

    return hostResult({ data: await call(target, ...formArgs(args, schemas)) })
  } catch (error) {
    if (isActionValidationError(error)) return hostResult({ validationErrors: error.errors }, error)

    if (isActionRefusal(error)) {
      // A backend's 429 - Laravel's throttle - is a rate limit, answered as
      // one: 429 with Retry-After, as refuse(…, { status: 429 }) is.
      return limited(
        hostResult(
          error.data === undefined
            ? { serverError: error.message }
            : { serverError: error.message, refusal: error.data },
          error,
        ),
        error,
      )
    }

    if (turnedAwayStatus(error) !== null) return hostResult({ serverError: (error as Error).message }, error)

    throw error
  }
}
