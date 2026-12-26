import { OFFERED } from './offered.js'
import {
  type Field,
  type Option,
  type OfferedChoices,
  type Resource,
  type SourceContext,
  relatedIn,
} from '../resource.js'

/** Whether a related row holds what `only` says it must. */
export const holds = (row: Record<string, unknown>, only: Record<string, string> = {}): boolean =>
  Object.entries(only).every(([column, value]) => String(row[column] ?? '') === value)

/** Refuse an `only` the related resource could not answer: its source is only ever given the filters it declares. */
export function answersOnly(owner: string, field: Field, resources: Resource[]): void {
  const other = resources.find((candidate) => candidate.name === field.relation)

  if (!other || other.mode === 'client') return

  for (const column of Object.keys(field.only ?? {})) {
    if (!other.filters.some((filter) => filter.key === column && filter.type === 'select'))
      throw new Error(
        `[press] ${owner}'s ${field.name} offers only some ${other.name} by ${column}, so ${other.name} needs it as a filter: filters: ['${column}'], or { key: '${column}', type: 'select', options: [...] }`,
      )
  }
}

/** The ids a form's values name, by the resource they are of: here and inside blocks. */
export function heldIn(fields: Field[], values: Record<string, unknown> | null): Map<string, string[]> {
  const held = new Map<string, string[]>()

  for (const { relation, value } of values ? relatedIn(fields, values) : [])
    held.set(relation, [...(held.get(relation) ?? []), String(value)])

  return held
}

/**
 * What a search of a related resource matches, or null for one that is not
 * searched: loaded whole in the browser anyway, or with no searchable column.
 */
export function searchedBy(related: Resource): string[] | null {
  if (related.mode === 'client') return null

  const columns = related.columns.filter((column) => column.searchable).map((column) => column.key)

  return columns.length > 0 ? columns : null
}

/**
 * A related resource's rows as choices, listed as the visitor: its key saved,
 * its title shown. All of them, or for a resource that can be searched its
 * first ones and `more` - then the ones matching `q`. `picked` are ids to
 * offer whatever the search, for a control to name what it already holds; one
 * the visitor cannot see, or that `filters` leaves out, is not
 * offered. One `only` leaves out is offered while it is in `kept`: what the
 * record being edited already names, archived since.
 */
export async function choicesOf(
  related: Resource,
  context: SourceContext,
  {
    q = '',
    filters = {},
    only = {},
    picked = [],
    kept = [],
  }: {
    q?: string
    filters?: Record<string, string>
    only?: Record<string, string> | undefined
    picked?: string[]
    kept?: string[]
  } = {},
): Promise<OfferedChoices> {
  const searchable = searchedBy(related)
  const whole = related.mode === 'client'
  const page = await related.source.list(
    {
      dir: 'asc',
      page: 1,
      perPage: searchable ? OFFERED : null,
      // One loaded whole declares no filters: its rows are narrowed here.
      filters: whole ? {} : { ...filters, ...only },
      searchable: searchable ?? [],
      ...(searchable && q ? { q } : {}),
    },
    context,
  )
  const more =
    searchable !== null &&
    ('next' in page ? page.next !== null && page.next !== undefined : page.total > page.rows.length)
  const option = (row: Record<string, unknown>): Option => ({
    value: String(row[related.key]),
    label: String(row[related.title]),
  })
  const options = page.rows.filter((row) => !whole || (holds(row, filters) && holds(row, only))).map(option)

  if (!more && !q && Object.keys(only).length === 0) return { options, more }

  const missing = [...new Set(picked)].filter((id) => !options.some((offered) => offered.value === id))
  const found = await Promise.all(missing.map((id) => related.source.find(id, context)))
  const held = found.filter(
    (row): row is NonNullable<typeof row> =>
      row !== null &&
      row !== undefined &&
      holds(row, filters) &&
      (holds(row, only) || kept.includes(String(row[related.key]))),
  )

  return { options: [...held.map(option), ...options], more }
}

/**
 * The field a form's control asks about, by the names that lead to it: a
 * field's own, or for one inside blocks the blocks field, the block and the
 * field - `lines.item.productId`.
 */
export function fieldAt(fields: Field[], path: string): Field | null {
  // An object's field is named under it, `address.countryId`.
  const own = fields.find((candidate) => candidate.name === path)

  if (own) return own

  const [name, block, ...rest] = path.split('.')
  const field = fields.find((candidate) => candidate.name === name)

  if (!field || block === undefined) return null

  return fieldAt(field.blocks?.find((candidate) => candidate.name === block)?.fields ?? [], rest.join('.'))
}

/** What a narrowed relation's rows must hold, from its followed fields' values: null while one of them is empty. */
export function narrowingOf(field: Field, values: readonly string[]): Record<string, string> | null {
  const columns = Object.keys(field.where ?? {})

  if (values.length !== columns.length || values.some((value) => value === '')) return null

  return Object.fromEntries(columns.map((column, at) => [column, values[at]!]))
}
