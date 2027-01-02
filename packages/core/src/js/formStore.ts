// Where a form's bound values live.
//
// Not React state, and that is the whole point. State in <Form> means every
// change re-renders everything the render prop returned — fine for the one or
// two fields a form usually binds, and the reason a field could not re-render
// on its own.
//
// A store can be subscribed to per field. A component calling useField('title')
// re-renders when `title` changes and at no other time, which is what
// react-hook-form's <Controller> achieves with a render prop and what this
// achieves without one.
//
// The form still re-renders for fields read through `field()` in the render
// prop, because that value is being read *in* the render prop and there is
// nowhere else for it to come from. Which of the two a field uses is the
// caller's choice, and the store is what makes the choice available.

import { canonicalName, pathOf } from './formEncoding.js'

export interface FormStore {
  get(name: string): unknown
  /** What a name started as: what the server rendered, and hydration has to match. */
  initial(name: string): unknown
  all(): Record<string, unknown>
  set(name: string, value: unknown): void
  reset(values?: Record<string, unknown>): void
  /** Called for every change, with the name that changed. */
  subscribe(listener: (name: string) => void): () => void
}

type Values = Record<string, unknown>

/** The pieces of a name, however it is spelt: `items[0].sku` is items, 0, sku. */
function piecesOf(name: string): string[] {
  const pieces = pathOf(name).filter((piece) => piece !== '')

  return pieces.length > 0 ? pieces : [name]
}

const valueAt = (values: Values, name: string): unknown =>
  piecesOf(name).reduce<unknown>((at, piece) => (at as Values | null | undefined)?.[piece], values)

/** The same values with one changed, and everything around it copied: a snapshot someone holds stays as it was. */
function withValue(at: unknown, [piece, ...rest]: string[], value: unknown): unknown {
  if (piece === undefined) return value

  const copy = Array.isArray(at)
    ? [...at]
    : typeof at === 'object' && at !== null
      ? { ...at }
      : /^\d+$/.test(piece)
        ? []
        : {}
  const inside = copy as Values

  inside[piece] = withValue(inside[piece], rest, value)

  return copy
}

/** One object, nested, so `address` and `address.city` are the same value and cannot disagree. */
const nested = (values: Values): Values =>
  Object.entries(values).reduce<Values>((all, [name, value]) => withValue(all, piecesOf(name), value) as Values, {})

/** Whether a change to one name is a change to the other: the same one, or one inside it. */
export function overlaps(one: string, other: string): boolean {
  const [a, b] = [canonicalName(one), canonicalName(other)]

  return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
}

export function createFormStore(starting: Values = {}): FormStore {
  const initial = nested(starting)
  let values = initial
  const listeners = new Set<(name: string) => void>()

  return {
    get: (name) => valueAt(values, name),
    initial: (name) => valueAt(initial, name),
    all: () => values,
    set(name, value) {
      // Identity matters: useSyncExternalStore compares snapshots, and handing
      // back a value that did not change would still be a render.
      if (Object.is(valueAt(values, name), value)) return

      values = withValue(values, piecesOf(name), value) as Values
      listeners.forEach((fn) => fn(name))
    },
    reset(next) {
      values = next ? nested(next) : initial
      // No name, so everything listening hears it. `reset` is the one change
      // that is not about a field.
      listeners.forEach((fn) => fn(''))
    },
    subscribe(listener) {
      listeners.add(listener)

      return () => listeners.delete(listener)
    },
  }
}
