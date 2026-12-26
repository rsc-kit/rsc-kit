// Filters beyond an enum's select: a free-text match on one column, a date
// range, and a related resource's rows. A source is told each by its kind -
// filters for a select's value, contains for text, between for a range - so a
// source written for selects alone is unchanged.

import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { TableProps } from '../src/admin/theme'
import { theme } from './theme'
import { defineResource, filterQuery } from '../src/resource'
import type { Filter, ListQuery, ResourceDefinition } from '../src/resource'
import { memorySource } from '../src/memory'

type Event = { id: number; message: string; at: string; level: 'info' | 'error'; siteId: number }
type Site = { id: number; name: string }

const eventForm = z.object({
  message: z.string(),
  at: z.string(),
  level: z.enum(['info', 'error']),
  siteId: z.number(),
})
const siteForm = z.object({ name: z.string() })

const seed: Event[] = [
  { id: 1, message: 'Deploy started', at: '2026-12-01T09:00:00Z', level: 'info', siteId: 1 },
  { id: 2, message: 'Deploy failed', at: '2026-12-05T10:00:00Z', level: 'error', siteId: 1 },
  { id: 3, message: 'Certificate renewed', at: '2026-12-10T11:00:00Z', level: 'info', siteId: 2 },
]

function resources(filters: ResourceDefinition<Event, typeof eventForm>['filters'], asked: ListQuery[] = []) {
  const source = memorySource<Event, z.infer<typeof eventForm>>(
    seed.map((row) => ({ ...row })),
    'id',
    (id, values) => ({ id, ...values }),
  )
  const recorded = {
    ...source,
    list: (query: ListQuery, context: { tenant: null }) => (asked.push(query), source.list(query, context)),
  }

  return [
    defineResource<Event>()({
      name: 'events',
      key: 'id',
      title: 'message',
      source: recorded as typeof source,
      table: (col) => [col.text('message'), col.date('at'), col.text('level'), col.relation('siteId', 'sites')],
      form: eventForm,
      fields: { siteId: { relation: 'sites' } },
      filters,
    }),
    defineResource<Site>()({
      name: 'sites',
      key: 'id',
      title: 'name',
      source: memorySource<Site, z.infer<typeof siteForm>>(
        [
          { id: 1, name: 'Blog' },
          { id: 2, name: 'Shop' },
        ],
        'id',
        (id, values) => ({ id, ...values }),
      ),
      table: (col) => [col.text('name')],
      form: siteForm,
    }),
  ]
}

const visit = <T,>(run: () => Promise<T>) => withRequest(new Request('http://panel.test/admin'), () => withCache(run))

async function tableOf(
  path: string,
  list: ReturnType<typeof resources>,
  search: Record<string, unknown>,
): Promise<TableProps> {
  const panel = definePanel({ theme, path, resources: list })
  // The section's boundary is the engine's; the panel's body is its child.
  const boundary = (panel.Table as (props: unknown) => ReactElement<{ children: ReactElement }>)({
    params: Promise.resolve({ resource: 'events' }),
    searchParams: Promise.resolve({ dir: 'asc', page: 1, ...search }),
  })
  const body = boundary.props.children

  return (await visit(async () => (body.type as (props: unknown) => Promise<ReactElement<TableProps>>)(body.props)))
    .props
}

describe('filterQuery', () => {
  const filters: Filter[] = [
    { key: 'level', label: 'Level', type: 'select', options: [] },
    { key: 'message', label: 'Message', type: 'text' },
    { key: 'at', label: 'At', type: 'dateRange' },
  ]

  test('tells a select as it is, text under contains, a range under between', () => {
    expect(
      filterQuery(filters, { level: 'error', message: 'deploy', at: '2026-12-01..2026-12-06', other: 'x' }),
    ).toEqual({
      filters: { level: 'error' },
      contains: { message: 'deploy' },
      between: { at: { from: '2026-12-01', to: '2026-12-06' } },
    })
  })

  test('leaves an end open, and drops what is not a day', () => {
    expect(filterQuery(filters, { at: '2026-12-01..' }).between).toEqual({ at: { from: '2026-12-01' } })
    expect(filterQuery(filters, { at: '..2026-12-06' }).between).toEqual({ at: { to: '2026-12-06' } })
    expect(filterQuery(filters, { at: 'yesterday..' })).toEqual({ filters: {} })
  })
})

describe('a table with text, date range and relation filters', () => {
  test('tells the source each by its kind, and the memory source filters by them', async () => {
    const asked: ListQuery[] = []
    const list = resources(['level', { key: 'message', type: 'text' }, { key: 'at', type: 'dateRange' }], asked)
    const table = await tableOf('/f1', list, { message: 'DEPLOY', at: '2026-12-02..2026-12-31' })

    expect(asked[0]).toMatchObject({
      filters: {},
      contains: { message: 'DEPLOY' },
      between: { at: { from: '2026-12-02', to: '2026-12-31' } },
    })
    expect(table.rows.map((row) => row.id)).toEqual(['2'])
    expect(table.query.filters).toEqual({ message: 'DEPLOY', at: '2026-12-02..2026-12-31' })
    expect(table.filters.map((filter) => [filter.key, filter.type, filter.label])).toEqual([
      ['level', 'select', 'Level'],
      ['message', 'text', 'Message'],
      ['at', 'dateRange', 'At'],
    ])
  })

  test("a relation filter offers the related resource's rows by title, and filters by id", async () => {
    const list = resources([{ key: 'siteId', type: 'relation' }])
    const table = await tableOf('/f2', list, { siteId: '2' })

    expect(table.filters).toEqual([
      {
        key: 'siteId',
        label: 'Site',
        type: 'select',
        relation: 'sites',
        options: [
          { value: '1', label: 'Blog' },
          { value: '2', label: 'Shop' },
        ],
      },
    ])
    expect(table.rows.map((row) => row.id)).toEqual(['3'])
  })

  test('is checked when the resource is defined', () => {
    expect(
      () =>
        defineResource<Event>()({
          name: 'bad',
          key: 'id',
          title: 'message',
          source: memorySource<Event, never>([], 'id', () => seed[0]!),
          table: (col) => [col.text('message')],
          form: eventForm,
          filters: [{ key: 'message', type: 'relation' }],
        }).filters,
    ).toThrow('the relation filter message needs a relation')
    expect(
      () =>
        defineResource<Event>()({
          name: 'bad2',
          key: 'id',
          title: 'message',
          source: memorySource<Event, never>([], 'id', () => seed[0]!),
          table: (col) => [col.text('message')],
          form: eventForm,
          filters: [{ key: 'message', type: 'range' as never }],
        }).filters,
    ).toThrow('type is select, relation, text or dateRange')
  })
})

describe('a select that says its own options', () => {
  const log = (filters: unknown) =>
    defineResource<Event>()({
      name: 'log',
      key: 'id',
      title: 'message',
      readOnly: true,
      source: { list: async () => ({ rows: seed, total: seed.length }), find: async () => null },
      table: (col) => [col.text('message'), col.badge('level').label('Severity')],
      filters: filters as [{ key: 'level'; type: 'select' }],
    })

  test('filters a read-only resource, which has no form to read them from', () => {
    expect(
      log([{ key: 'level', type: 'select', options: ['info', { value: 'error', label: 'Went wrong', group: 'Bad' }] }])
        .filters,
    ).toEqual([
      {
        key: 'level',
        label: 'Severity',
        type: 'select',
        options: [
          { value: 'info', label: 'Info' },
          { value: 'error', label: 'Went wrong', group: 'Bad' },
        ],
      },
    ])
  })

  test('wins over the form, with its own label', () => {
    const [events] = resources([{ key: 'level', type: 'select', label: 'Kind', options: ['error'] }])

    expect(events!.filters[0]).toEqual({
      key: 'level',
      label: 'Kind',
      type: 'select',
      options: [{ value: 'error', label: 'Error' }],
    })
  })

  test('is refused with none, and on a filter that is no select', () => {
    expect(() => log(['level'])).toThrow('needs an enum field in the form, or options on the filter')
    expect(() => log([{ key: 'level', type: 'text', options: ['info'] }])).toThrow('has options, so its type is select')
  })
})
