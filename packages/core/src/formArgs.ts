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
