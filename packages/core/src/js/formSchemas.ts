/**
 * The backend's schema for the action a form posts to, in the browser.
 *
 * A backend can describe an action's input as JSON Schema - Laravel's
 * FormRequest `schema()`, written to rsc-host.json with its own rendered
 * messages - and `<Form action={signup}>` then checks it on blur and on
 * submit with no `schema` prop: the backend's rules are the only copy.
 *
 * Nothing rides in a page. Most forms are in client components, which no
 * server render sees, so the page could not say which action is on it. The
 * build writes a chunk per action instead, and an index from action id to
 * chunk; a form loads the index when a field first takes focus and its
 * action's chunk, with the validator, on its first check. Immutable files,
 * cached across pages, and nothing at all for a visitor who never types.
 * An app whose backend declares no schema registers no loader, and this is
 * never asked.
 *
 * A check in the browser is a courtesy: the backend validates what arrives
 * either way, so a chunk that fails to load is a form without early checks,
 * not a form that cannot be sent.
 */

import type { StandardSchemaV1 } from './standardSchema.js'
import { actionId } from './queryClient.js'

/** What the build writes for one action. */
export interface BackendSchema {
  schema: unknown
  /** Field path, then JSON Schema keyword, to the backend's own message. */
  messages?: Record<string, Record<string, string>>
}

type Load = () => Promise<{ default: BackendSchema }>

/** The build's index: each action stub with a schema, beside its chunk. */
type Index = () => Promise<{ entries: ReadonlyArray<readonly [reference: unknown, load: Load]> }>

let index: Index | null = null
let byId: Promise<Map<string, Load>> | null = null

/** @internal Registered by the generated browser entry, only when the backend lists a schema. */
export function setFormSchemas(load: Index | null): void {
  index = load
  byId = null
}

function table(): Promise<Map<string, Load>> {
  byId ??= index!()
    .then(async ({ entries }) => {
      const named = await Promise.all(
        entries.map(async ([reference, load]) => [await actionId(reference as object), load] as const),
      )

      return new Map(named.filter((entry): entry is readonly [string, Load] => entry[0] !== null))
    })
    .catch((error: unknown) => {
      // Asked again next time: a network blip is not a verdict.
      byId = null

      throw error
    })

  return byId
}

/** Start loading the index, so a first check does not wait for it. */
export function preloadFormSchemas(): void {
  if (index) table().catch(() => {})
}

const fromBackend = new WeakSet<object>()

/** Whether a schema is a backend's, whose blank optional fields must not be posted - see Form. */
export function isBackendSchema(schema: unknown): boolean {
  return typeof schema === 'object' && schema !== null && fromBackend.has(schema)
}

const found = new WeakMap<object, Promise<StandardSchemaV1 | null>>()

/**
 * The backend's schema for an action, or null when it declared none - or the
 * action is not one of the backend's, or this app has no backend schemas.
 */
export function backendSchemaOf(action: unknown): Promise<StandardSchemaV1 | null> {
  if (!index || typeof action !== 'function') return Promise.resolve(null)

  let pending = found.get(action)

  if (!pending) {
    pending = (async () => {
      const id = await actionId(action)
      const load = id === null ? undefined : (await table()).get(id)

      if (!load) return null

      const [{ default: described }, { fromJsonSchema }] = await Promise.all([
        load(),
        import('json-schema-to-standard'),
      ])
      // A blank control is "", and to a form that is a field left empty - as
      // it is to Laravel's `sometimes` and Go's zero value.
      const schema = fromJsonSchema(described.schema as never, { messages: described.messages, emptyIsMissing: true })

      fromBackend.add(schema)

      return schema as StandardSchemaV1
    })().catch(() => {
      found.delete(action)

      return null
    })

    found.set(action, pending)
  }

  return pending
}
