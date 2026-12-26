/**
 * What makes a field depend on another, as plain data: the browser applies it
 * while the visitor types, and the server applies it again to what was sent,
 * so the two cannot disagree. No functions - a field crosses to the browser.
 */
import type { FieldCurrency } from './money.js'

export type Scalar = string | number | boolean

/**
 * When something holds, as plain data:
 *
 *   { when: 'type', is: 'business' }        a field is one value, or one of several
 *   { when: 'type', not: 'person' }         a field is none of them
 *   { when: 'shipping' }                    a field is filled in, or switched on
 *   { fact: 'mode', is: 'test' }            one of the facts the app gives the form
 *   { editing: true }                       the form edits a record, not creates one
 *   { all: [...] }, { any: [...] }          every one of several holds, or one of them
 *
 * A field's `visible`, `disabled` and `required` take one. A fact and
 * `editing` are known before the form is drawn, so the server settles them
 * there; what reaches the browser reads only the form's own fields, as they
 * are typed.
 */
export type Condition =
  | { when: string; is?: Scalar | Scalar[]; not?: Scalar | Scalar[] }
  | { fact: string; is?: Scalar | Scalar[]; not?: Scalar | Scalar[] }
  | { editing: boolean }
  | { all: readonly Condition[] }
  | { any: readonly Condition[] }

/** What a form knows before anyone types: whether it edits, and the app's facts. */
export interface Situation {
  editing: boolean
  facts: Facts
  /** The panel's time zone, for its date and time fields; the server's when it says none. */
  zone?: string
}

/** The app's facts for a form: { mode: 'test' }. A fact the app did not give reads as empty. */
export type Facts = Record<string, Scalar | null | undefined>

/**
 * A value made from another field's: `{ field: 'title' }` fills a slug while
 * the title is typed, until someone edits the slug by hand. Left empty, the
 * server fills it the same way.
 */
export interface Derivation {
  field: string
  /** What is made of it. A slug: lowercase letters, digits and dashes. */
  as?: 'slug'
}

/** A field's value as a condition reads it: a toggle is on or off, anything else its text. */
export type Read = (name: string) => string | boolean

/** Whether a value matches `is` or `not`, or with neither, is filled in or switched on. */
function matches(
  actual: string | boolean | Scalar | null | undefined,
  is: Scalar | Scalar[] | undefined,
  not: Scalar | Scalar[] | undefined,
): boolean {
  const text = actual === null || actual === undefined ? '' : String(actual)
  const listed = (values: Scalar | Scalar[]) => ([] as Scalar[]).concat(values).map(String).includes(text)

  if (is !== undefined) return listed(is)
  if (not !== undefined) return !listed(not)

  return actual === true || (typeof actual === 'string' && actual !== '') || typeof actual === 'number'
}

/**
 * Whether a condition holds for the form as it is. Without a situation, a
 * fact or `editing` throws: the server settles those before the fields reach
 * the browser, and one left unsettled is press's mistake, not a false.
 */
export function holds(condition: Condition, read: Read, situation?: Situation): boolean {
  if ('all' in condition) return condition.all.every((inner) => holds(inner, read, situation))
  if ('any' in condition) return condition.any.some((inner) => holds(inner, read, situation))
  if ('when' in condition) return matches(read(condition.when), condition.is, condition.not)
  if (!situation)
    throw new Error(
      `[press] a condition on ${'fact' in condition ? `the fact ${condition.fact}` : 'editing'} reached the browser unsettled`,
    )
  if ('editing' in condition) return condition.editing === situation.editing

  return matches(situation.facts[condition.fact], condition.is, condition.not)
}

/** What `resolved` needs of a field: its name, whether it is a switch, and when it is off. */
export interface Conditional {
  name: string
  type?: string
  visible?: Condition
  disabled?: Condition
  /** Disabled, it still has a value: the record's, on an edit. */
  keeps?: boolean
}

/** A record's value as a condition reads a field's control. */
export function asRead(value: unknown): string | boolean {
  if (typeof value === 'boolean') return value
  if (Array.isArray(value)) return asRead(value[0])

  return value === undefined || value === null ? '' : value instanceof Date ? value.toISOString() : String(value)
}

/**
 * The form as its conditions see it. A field that is off - hidden, or
 * disabled - is not sent by a browser, so to every other field's condition it
 * reads as empty, wherever its control was left. That is gone round until
 * nothing changes, since a field turned off can turn another off; a field
 * whose condition reads itself could flip for ever, so it stops after as many
 * rounds as there are fields. The browser and the server both decide by this,
 * so a field the browser asks for is the one the server refuses empty.
 *
 * One disabled on an edit is not empty: it shows what the record holds, and
 * the save keeps it. `had` is the record, and it reads as that.
 */
export function resolved(
  fields: readonly Conditional[],
  raw: Read,
  had?: (name: string) => unknown,
): { read: Read; off: ReadonlySet<string> } {
  const toggles = new Set(fields.filter((field) => field.type === 'toggle').map((field) => field.name))
  const keeping = new Set(fields.filter((field) => field.keeps).map((field) => field.name))
  const reader =
    (off: ReadonlySet<string>, hidden: ReadonlySet<string>): Read =>
    (name) => {
      if (!off.has(name)) return raw(name)

      const kept = had && keeping.has(name) && !hidden.has(name) ? had(name) : undefined

      return toggles.has(name) ? kept === true : asRead(kept)
    }
  const named = (keep: (field: Conditional) => boolean) => new Set(fields.filter(keep).map((field) => field.name))
  const same = (one: ReadonlySet<string>, other: ReadonlySet<string>) =>
    one.size === other.size && [...one].every((name) => other.has(name))
  let off: ReadonlySet<string> = new Set()
  let hidden: ReadonlySet<string> = new Set()

  for (let round = 0; round <= fields.length; round++) {
    const read = reader(off, hidden)
    const unseen = named((field) => field.visible !== undefined && !holds(field.visible, read))
    const next = named(
      (field) => unseen.has(field.name) || (field.disabled !== undefined && holds(field.disabled, read)),
    )

    if (same(next, off) && same(unseen, hidden)) return { read, off }

    off = next
    hidden = unseen
  }

  return { read: reader(off, hidden), off }
}

/** Always true and always false, as conditions: every one of none, and one of none. */
export const ALWAYS: Condition = { all: [] }
export const NEVER: Condition = { any: [] }

/**
 * A condition with its facts and `editing` decided, so what is left reads
 * only fields. A part that is decided becomes ALWAYS or NEVER, and a group
 * that one decides is decided whole: { all: [NEVER, ...] } is NEVER.
 */
export function settle(condition: Condition, situation: Situation): Condition {
  if ('when' in condition) return condition
  if ('fact' in condition || 'editing' in condition) return holds(condition, () => '', situation) ? ALWAYS : NEVER

  const every = 'all' in condition
  const parts = (every ? condition.all : condition.any)
    .map((inner) => settle(inner, situation))
    .filter((inner) => !isDecided(inner, every))

  if (parts.some((inner) => isDecided(inner, !every))) return every ? NEVER : ALWAYS
  if (parts.length === 1) return parts[0]!

  return every ? { all: parts } : { any: parts }
}

/** ALWAYS when `as` is true, NEVER when it is false. */
function isDecided(condition: Condition, as: boolean): boolean {
  const parts = as
    ? (condition as { all?: readonly Condition[] }).all
    : (condition as { any?: readonly Condition[] }).any

  return Array.isArray(parts) && parts.length === 0 && Object.keys(condition).length === 1
}

/** The fields a condition reads. */
export function fieldsRead(condition: Condition): string[] {
  if ('all' in condition) return condition.all.flatMap(fieldsRead)
  if ('any' in condition) return condition.any.flatMap(fieldsRead)

  return 'when' in condition ? [condition.when] : []
}

/** A condition with the fields it reads renamed: inside a block, `content.2.` goes in front. */
function reading(condition: Condition, rename: (name: string) => string): Condition {
  if ('all' in condition) return { all: condition.all.map((inner) => reading(inner, rename)) }
  if ('any' in condition) return { any: condition.any.map((inner) => reading(inner, rename)) }

  return 'when' in condition ? { ...condition, when: rename(condition.when) } : condition
}

/** "Café & Bar - Downtown" is "cafe-bar-downtown". */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** What `renamed` reads of a field: its name, and wherever it names another. */
interface Named {
  name: string
  visible?: Condition
  disabled?: Condition
  requiredWhen?: Condition
  from?: Derivation
  options?: { visible?: Condition }[]
  where?: Record<string, string>
  currency?: FieldCurrency
}

/**
 * A block's field as it is posted: named under its block, `content.2.title`,
 * and its conditions and slug reading the fields of the same block. The
 * server reads a post by this and the browser draws by it, so the two agree.
 */
export function inBlock<F extends Named>(inner: F, prefix: string): F {
  return renamed(inner, (name) => prefix + name)
}

/** A field under another name, and every field it names - in a condition, a narrowing, a currency - renamed the same way. */
export function renamed<F extends Named>(inner: F, rename: (name: string) => string): F {
  return {
    ...inner,
    ...(inner.options?.some((option) => option.visible)
      ? {
          options: inner.options.map((option) =>
            option.visible ? { ...option, visible: reading(option.visible, rename) } : option,
          ),
        }
      : {}),
    ...(inner.where
      ? { where: Object.fromEntries(Object.entries(inner.where).map(([column, field]) => [column, rename(field)])) }
      : {}),
    ...(typeof inner.currency === 'object' && 'field' in inner.currency
      ? { currency: { field: rename(inner.currency.field) } }
      : {}),
    name: rename(inner.name),
    ...(inner.visible ? { visible: reading(inner.visible, rename) } : {}),
    ...(inner.disabled ? { disabled: reading(inner.disabled, rename) } : {}),
    ...(inner.requiredWhen ? { requiredWhen: reading(inner.requiredWhen, rename) } : {}),
    ...(inner.from ? { from: { ...inner.from, field: rename(inner.from.field) } } : {}),
  }
}
