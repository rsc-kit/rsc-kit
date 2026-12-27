import { isRedirectSignal } from '@rsc-kit/core/redirect'
import type { Field } from '../resource.js'
import { ROW } from '../resource.js'
import { pairKeys, pairValues } from '../values.js'

/**
 * Values as a form posts them: a toggle by being there, a list's rows and a
 * blocks field's under their numbered names, an object's parts under its own.
 * What a form types is text, so a number is its digits and a Date its instant.
 */
export function posted(values: Record<string, unknown>, fields: Field[] = []): FormData {
  const form = new FormData()

  write(form, '', values, fields)

  return form
}

function write(form: FormData, prefix: string, values: Record<string, unknown>, fields: Field[]): void {
  for (const [key, value] of Object.entries(values)) {
    const name = `${prefix}${key}`
    const field = fields.find((candidate) => candidate.name === key)

    if (value === null || value === undefined || value === false) continue

    if (field?.type === 'keyvalue' && isPlain(value)) {
      for (const [pair, held] of Object.entries(value)) {
        form.append(pairKeys(name), pair)
        form.append(pairValues(name), String(held))
      }
    } else if (field?.type === 'custom') {
      form.append(name, JSON.stringify(value))
    } else if (Array.isArray(value) && value.some(isPlain)) {
      for (const [index, row] of value.entries()) writeRow(form, `${name}.${index}.`, row, field)
    } else if (isPlain(value)) {
      write(form, `${name}.`, value, inside(fields, key))
    } else {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item !== null && item !== undefined) form.append(name, item instanceof Blob ? item : textOf(item, field))
      }
    }
  }
}

/** A list's row, or a block as a record keeps one: { type, data }. */
function writeRow(form: FormData, prefix: string, row: Record<string, unknown>, field?: Field): void {
  const block = field?.type === 'blocks'
  const type = block ? String(row.type) : ROW
  const kind = field?.blocks?.find((candidate) => candidate.name === type)

  form.append(`${prefix}$type`, type)
  // The row it already is, when the list tells its rows apart.
  if (field?.rowKey && row[field.rowKey] != null) form.append(`${prefix}$key`, String(row[field.rowKey]))

  write(form, prefix, block ? ((row.data ?? {}) as Record<string, unknown>) : row, kind?.fields ?? [])
}

/** An object's fields, named as they are within it. */
const inside = (fields: Field[], group: string): Field[] =>
  fields
    .filter((field) => field.group?.name === group)
    .map((field) => ({ ...field, name: field.name.slice(group.length + 1) }))

function textOf(value: unknown, field?: Field): string {
  if (value === true) return 'on'
  if (value instanceof Date) return field?.type === 'date' ? value.toISOString().slice(0, 10) : value.toISOString()

  return String(value)
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}

/** What one of panel.act's saves or sign-ins answered: a refusal, data, or where it sent the visitor. */
export interface ActAnswer {
  data?: unknown
  validationErrors?: Record<string, string[]>
  serverError?: string
  redirected?: string
}

/** An action run for a test: where it would send the visitor is its answer, as a refusal is. */
export async function answered(run: () => Promise<unknown>): Promise<ActAnswer> {
  try {
    return (await run()) as ActAnswer
  } catch (error) {
    if (isRedirectSignal(error)) return { redirected: (error as { location: string }).location }

    throw error
  }
}
