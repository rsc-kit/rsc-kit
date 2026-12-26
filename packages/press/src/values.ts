/**
 * Reading a form's values by its fields, as a save reads them. Kept apart
 * from resource.ts, with nothing of the server in it, because the browser
 * reads a form the same way: useFormValues() is this, while the visitor
 * types.
 */
import type { Field } from './resource.js'
import type { Read } from './conditions.js'
import { inBlock, resolved, slugify } from './conditions.js'
import { instantOf } from './dates.js'
import { currencyFrom, decimalsOf, shifted } from './money.js'

/** Whether a posted value is an upload's token, rather than the value a field already had. */
export const isToken = (value: string): boolean => value.startsWith(UPLOAD_TOKEN)

/** What an upload's token starts with. */
export const UPLOAD_TOKEN = 'press-upload:'

/**
 * The name a secret field's Clear posts under, its value the field's name:
 * the one way to empty a secret, since leaving it empty keeps what is stored.
 */
export const CLEAR_SECRET = 'press-clear'

/** The field a form sends to save over a record that changed: the version the visitor was told of. */
export const SAVE_OVER = 'press-save-over'

/**
 * A submitted form's values as the schema expects them, by its fields: a
 * resource's, a public form's, a block's. A checkbox that is off is not in
 * FormData at all, so a toggle is whether its name arrived; an empty optional
 * field is left out rather than sent as "".
 */
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i

/** A posted form's fields as a condition reads them. */
export function readerOf(fields: Field[], form: FormData): Read {
  const types = new Map(fields.map((field) => [field.name, field.type]))

  return (name) => (types.get(name) === 'toggle' ? form.has(name) : String(form.get(name) ?? ''))
}

export function valuesFrom(
  target: { fields: Field[] },
  form: FormData,
  editing = false,
  /** What the record holds, for what a form cannot say: the currency of an amount, its field disabled. */
  had: (name: string) => unknown = () => undefined,
  /** In a list's row or a block, what the form around it says of one of its own fields. */
  around: (name: string) => unknown = () => undefined,
): Record<string, unknown> {
  const raw = readerOf(target.fields, form)
  const { off } = resolved(target.fields, raw, had)

  /** What a field holds now: posted, or the record's where this form cannot change it. */
  const now = (name: string) => (off.has(name) ? null : form.get(name)) ?? had(name)

  // A slug left empty is made here as the browser would have: with
  // JavaScript off, or posted by something that is not a browser.
  const made = new Map<string, string>()

  for (const field of target.fields) {
    if (field.from && String(form.get(field.name) ?? '') === '') {
      const slug = slugify(String(raw(field.from.field)))

      if (slug !== '') made.set(field.name, slug)
    }
  }

  return Object.fromEntries(
    target.fields.flatMap((field): [string, unknown][] => {
      // Hidden or disabled by its condition: what a post sent for it anyway
      // is dropped, as the browser would not have sent it.
      if (off.has(field.name)) return []

      if (field.type === 'toggle') return [[field.name, form.has(field.name)]]
      if (field.type === 'blocks') return [[field.name, blocksFrom(field, form, had, now)]]
      if (field.type === 'list') return [[field.name, blocksFrom(field, form, had, now).map((row) => row.data)]]
      if (field.type === 'file' || field.type === 'image') return fileFrom(field, form)
      if (field.type === 'custom') return customFrom(field, form)
      if (field.type === 'keyvalue') return pairsFrom(field, form)
      if (field.type === 'lines') return linesFrom(field, form)
      if (field.multiple) return [[field.name, picksFrom(field, form)]]
      // Cleared: emptied whatever was typed, null where the schema takes one.
      if (field.type === 'secret' && form.getAll(CLEAR_SECRET).includes(field.name))
        return [[field.name, field.nullable ? null : '']]

      const value = made.get(field.name) ?? form.get(field.name)

      // A write-only field is never sent to the edit form, so one that comes
      // back empty from an edit was left alone, not emptied: it is left out,
      // required or not, and the save keeps what is stored.
      if (value === null) return []

      // Emptied: null where the schema takes one, so an update can clear what
      // was stored, and left out where it does not. A write-only field never
      // showed what it holds, so an empty one says nothing about it.
      if (value === '' && field.nullable && !field.writeOnly) return [[field.name, null]]
      if (value === '' && (!field.required || (editing && field.writeOnly))) return []

      // A number field arrives as text. Converted here, so the schema says
      // z.number() and not z.coerce.number() - the same schema an API would
      // use - and a field that is not a number stays text for it to refuse.
      // A decimal number only, as a number input writes one: Number() alone
      // would also read "0x1A" as 26 and "0b11" as 3.
      if (
        (field.type === 'number' || field.numeric) &&
        typeof value === 'string' &&
        DECIMAL.test(value.trim()) &&
        Number.isFinite(Number(value))
      ) {
        return [[field.name, Number(value)]]
      }

      if (field.type === 'money' && typeof value === 'string' && DECIMAL.test(value.trim())) {
        const from = currencyFrom(field.currency)
        const outside = typeof field.currency === 'object' && 'form' in field.currency
        const currency = from === null ? field.currency : outside ? around(from) : now(from)
        const places = field.minorUnits ? decimalsOf(String(currency ?? '')) : 0
        const amount = places === null ? Number.NaN : shifted(value, places)

        // In no currency yet, an amount is only its text: the schema refuses it beside the missing currency.
        return [[field.name, Number.isFinite(amount) ? amount : value]]
      }

      if (field.type === 'datetime' && typeof value === 'string') return [[field.name, instantOf(value, field.zone)]]

      return [[field.name, value]]
    }),
  )
}

/**
 * A record with an object's parts beside it, under the names its fields have:
 * `{ address: { city } }` has `address.city` too. What reads a value by its
 * field's name reads this; one already so is answered as it is.
 */
export function flat(fields: Field[], values: Record<string, unknown>): Record<string, unknown> {
  const parts = fields.flatMap((field): [string, unknown][] => {
    const held = field.group && !(field.name in values) ? values[field.group.name] : null
    const key = field.group ? field.name.slice(field.group.name.length + 1) : ''

    return typeof held === 'object' && held !== null && key in held
      ? [[field.name, (held as Record<string, unknown>)[key]]]
      : []
  })

  return parts.length > 0 ? { ...values, ...Object.fromEntries(parts) } : values
}

/**
 * A form's values as its schema takes them: each object put back together
 * from its fields. One that may be absent and has nothing filled in is left
 * out - or is null, where the schema takes null and the form was drawn with
 * it - rather than refused for parts nobody gave.
 */
export function nest(fields: Field[], values: Record<string, unknown>, form: FormData): Record<string, unknown> {
  const groups = new Map<string, Field[]>()

  for (const field of fields)
    if (field.group) groups.set(field.group.name, [...(groups.get(field.group.name) ?? []), field])

  if (groups.size === 0) return values

  const out = { ...values }

  for (const [name, parts] of groups) {
    const { optional, nullable } = parts[0]!.group!
    const drawn = parts.some((part) => form.has(part.name) || part.name in values)
    const inner = Object.fromEntries(
      parts.flatMap((part) => (part.name in values ? [[part.name.slice(name.length + 1), values[part.name]]] : [])),
    )

    for (const part of parts) delete out[part.name]

    if (!drawn) continue
    if (!optional || !Object.values(inner).every(isEmpty)) out[name] = inner
    else if (nullable) out[name] = null
  }

  return out
}

/** A value nobody gave: nothing, a switch left off, a list or object of nothing. */
function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null || value === '' || value === false) return true
  if (Array.isArray(value)) return value.length === 0

  return (
    typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).length === 0
  )
}

/** What a keyvalue field's names, and its values, post under. */
export const pairKeys = (name: string): string => `${name}.key`
export const pairValues = (name: string): string => `${name}.value`

/** A keyvalue field's rows as posted, in order, without those left wholly empty. */
export function pairsOf(name: string, form: FormData): [key: string, value: string][] {
  const values = form.getAll(pairValues(name)).map(String)

  return form
    .getAll(pairKeys(name))
    .map((key, index): [string, string] => [String(key).trim(), values[index] ?? ''])
    .filter(([key, value]) => key !== '' || value !== '')
}

/**
 * A keyvalue field's object. Not drawn at all, it is left out and the save
 * keeps what is stored; drawn with no pairs it is empty, which is an answer.
 */
function pairsFrom(field: Field, form: FormData): [string, unknown][] {
  if (!form.has(field.name) && !form.has(pairKeys(field.name))) return []

  return [[field.name, Object.fromEntries(pairsOf(field.name, form))]]
}

/**
 * A lines field's texts, in order, without those left empty: one input each
 * under the field's own name, and one more that says it was drawn. Not drawn
 * at all, it is left out and the save keeps what is stored.
 */
function linesFrom(field: Field, form: FormData): [string, unknown][] {
  if (!form.has(field.name)) return []

  return [
    [
      field.name,
      form
        .getAll(field.name)
        .map((line) => String(line).trim())
        .filter((line) => line !== ''),
    ],
  ]
}

/**
 * A custom field's value, posted as JSON. Not posted at all - an edit whose
 * field was never drawn - leaves it out, and the save keeps what is stored.
 * Text that is not JSON goes to the schema as it is, for it to refuse.
 */
function customFrom(field: Field, form: FormData): [string, unknown][] {
  const sent = form.get(field.name)

  if (typeof sent !== 'string' || sent === '') return []

  try {
    return [[field.name, JSON.parse(sent)]]
  } catch {
    return [[field.name, sent]]
  }
}

/**
 * A file field's value: the file chosen, else the value it already had
 * (sent back by the form beside the file input), else nothing - or null
 * when it was emptied and may be. A kept value is the browser's word, so
 * parse() takes it only if the record already had it.
 */
function fileFrom(field: Field, form: FormData): [string, unknown][] {
  const sent = form.getAll(field.name)
  const uploaded = field.direct && sent.find((entry) => typeof entry === 'string' && isToken(entry))

  // Already in the bucket: the file, if the input posted it too, is the same one.
  if (uploaded) return [[field.name, uploaded]]

  const chosen = sent.find((entry): entry is File => typeof entry !== 'string' && entry.size > 0)

  if (chosen) return [[field.name, chosen]]

  const kept = sent.find((entry) => typeof entry === 'string' && entry !== '')

  if (kept !== undefined) return [[field.name, kept]]

  return field.nullable && sent.length > 0 ? [[field.name, null]] : []
}

/** A block as a form posts it: `from` is where it stood in the record when the edit form was drawn. */
export type PostedBlock = { type: string; data: Record<string, unknown>; from?: number }

/**
 * A blocks field's list, read from `name.0.$type`, `name.0.heading`, ... until
 * an index is missing, and `name.0.$from` for a block the record already had:
 * a $, so an item may have a `type` or a `from` of its own. A list with a
 * rowKey posts each row's as `name.0.$key`; the save takes one only if the
 * record has a row of that key, and once, so a key made up is a new row.
 */
function blocksFrom(
  field: Field,
  form: FormData,
  had: (name: string) => unknown,
  around: (name: string) => unknown,
): PostedBlock[] {
  const out: PostedBlock[] = []
  const rows = had(field.name)
  const stored: unknown[] = Array.isArray(rows) ? rows : []
  const { rowKey } = field
  const taken = new Set<unknown>()

  for (let index = 0; form.has(`${field.name}.${index}.$type`); index++) {
    const prefix = `${field.name}.${index}.`
    const type = String(form.get(`${prefix}$type`))
    const spec = field.blocks?.find((candidate) => candidate.name === type)
    const from = String(form.get(`${prefix}$from`) ?? '')

    if (!spec) {
      out.push({ type, data: {} })
      continue
    }

    const key = rowKey ? form.get(`${prefix}$key`) : null
    const row = typeof key === 'string' && key !== '' ? keyed(stored, rowKey!, key) : undefined
    const before = rowKey
      ? taken.has(row)
        ? undefined
        : row
      : /^\d{1,4}$/.test(from)
        ? stored[Number(from)]
        : undefined

    taken.add(before)

    const held = (field.type === 'list' ? before : (before as PostedBlock | undefined)?.data) as
      Record<string, unknown> | null | undefined
    const data = valuesFrom(
      {
        fields: spec.fields.map((inner) => inBlock(inner, prefix)),
      },
      form,
      false,
      (name) => held?.[name.slice(prefix.length)] ?? had(name),
      around,
    )

    out.push({
      type,
      data: {
        ...(rowKey && before ? { [rowKey]: (before as Record<string, unknown>)[rowKey] } : {}),
        ...Object.fromEntries(Object.entries(data).map(([name, value]) => [name.slice(prefix.length), value])),
      },
      ...(/^\d{1,4}$/.test(from) ? { from: Number(from) } : {}),
    })
  }

  return out
}

/** The stored row of a key, whatever type the record keeps it as. */
function keyed(rows: unknown[], rowKey: string, key: string): unknown {
  return rows.find((row) => {
    const own = (row as Record<string, unknown> | null)?.[rowKey]

    return own !== undefined && own !== null && String(own) === key
  })
}

/**
 * A select of several: each pick a value of its own under the field's name,
 * none at all when nothing is picked - an empty array, which is an answer. A
 * numeric one's picks converted, as a number field's value is.
 */
function picksFrom(field: Field, form: FormData): unknown[] {
  const picks = form.getAll(field.name).filter((pick): pick is string => typeof pick === 'string' && pick !== '')

  return field.numeric
    ? picks.map((pick) => (DECIMAL.test(pick.trim()) && Number.isFinite(Number(pick)) ? Number(pick) : pick))
    : picks
}
