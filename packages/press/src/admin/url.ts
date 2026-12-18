/**
 * The url schemas a panel's route files export. Standard Schemas written by
 * hand, so the panel depends on no validation library: the engine reads a
 * page's params and searchParams through `~standard`, whichever made it.
 */
import { standardSchema } from '../standard.js'
import type { Checked } from '../standard.js'

const schema = <T>(validate: (value: Record<string, unknown>) => Checked<T>) =>
  standardSchema<T>((value) =>
    typeof value === 'object' && value !== null
      ? validate(value as Record<string, unknown>)
      : { issues: [{ message: 'Expected an object', path: [] }] },
  )

const text = (value: unknown) =>
  typeof value === 'string' ? value : Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined

export type ListSearch = {
  q?: string
  sort?: string
  dir: 'asc' | 'desc'
  page: number
  /** Where a list paged by cursor is. */
  cursor?: string
  /** A filter: any other key. */
  [filter: string]: string | number | undefined
}

/** A resource's list page reads these from its url. A filter is any other key. */
export const listSearch = schema<ListSearch>((value) => {
  const out: ListSearch = { dir: 'asc', page: 1 }

  for (const [key, raw] of Object.entries(value)) {
    const given = text(raw)

    if (given === undefined) continue

    if (key === 'dir') out.dir = given === 'desc' ? 'desc' : 'asc'
    else if (key === 'page') {
      const page = Number(given)

      // A page that is not one is the first, rather than a 400: an old link
      // or a hand-edited url should still show the table.
      out.page = Number.isInteger(page) && page >= 1 ? page : 1
    } else out[key] = given
  }

  return { value: out }
})

/**
 * The list's url at a cursor, keeping the search, sort and filters the visitor
 * is on - a cursor is only good for the query that handed it out.
 */
export function cursorHref(
  base: string,
  query: { q?: string; sort?: string; dir: 'asc' | 'desc'; filters: Record<string, string> },
  cursor: string,
): string {
  const search = new URLSearchParams()

  if (query.q) search.set('q', query.q)
  if (query.sort) search.set('sort', query.sort)
  if (query.sort && query.dir === 'desc') search.set('dir', 'desc')
  for (const [key, value] of Object.entries(query.filters)) if (value) search.set(key, value)
  search.set('cursor', cursor)

  return `${base}?${search}`
}

const params = <K extends string>(...keys: K[]) =>
  schema<Record<K, string>>((value) => {
    const missing = keys.filter((key) => text(value[key]) === undefined)

    if (missing.length) return { issues: missing.map((key) => ({ message: 'Required', path: [key] })) }

    // The rest are kept: a panel at '/[team]/admin' reads its own segment
    // from the same params its pages are given.
    const kept = Object.entries(value).flatMap(([key, raw]) => {
      const given = text(raw)

      return given === undefined ? [] : [[key, given] as const]
    })

    return { value: Object.fromEntries(kept) as Record<K, string> }
  })

export const resourceParams = params('resource')

export const recordParams = params('resource', 'id')

export type PluginsSearch = {
  /** A manifest url under review. */
  review?: string
}

/** The plugins page reads the manifest it is reviewing from its url. */
export const pluginsSearch = schema<PluginsSearch>((value) => {
  const review = text(value.review)

  return { value: review ? { review } : {} }
})
