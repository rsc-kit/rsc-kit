import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import * as z from 'zod'
import { draw, handed } from './draw'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { AdminTheme, DashboardProps, TableProps } from '../src/admin/theme'
import type { Field } from '../src/resource'
import { defineBlock } from '../src/blocks'
import { defineBlueprint } from '../src/forms/blueprint'
import { memorySource } from '../src/memory'
import { definePages } from '../src/pages/pages'
import { defineResource } from '../src/resource'
import type { DataSource, ListQuery, SourceContext, Tenant } from '../src/resource'
import { perTenant } from '../src/tenant'
import { theme } from './theme'

/**
 * The two calls a source may have besides its five. findMany: a table's
 * relation column asks for the rows its page names, not the whole related
 * resource. count: the dashboard asks how many, not for a page of one. A
 * source with neither is asked exactly what it was asked before there were any.
 */
type Category = { id: number; name: string }
type Product = { id: number; name: string; categoryId: number | null; secondId: number | null }

const acme: Tenant = { id: 'acme', name: 'Acme' }
const globex: Tenant = { id: 'globex', name: 'Globex' }
const form = z.object({ name: z.string() })
const productForm = z.object({ name: z.string(), categoryId: z.number().int() })
const seed = (): Category[] => [
  { id: 1, name: 'Lighting' },
  { id: 2, name: 'Desks' },
  { id: 3, name: 'Chairs' },
  { id: 4, name: 'Rugs' },
]

type Call = ['list', ListQuery, SourceContext] | ['findMany', string[], SourceContext] | ['count', SourceContext]

/** A source that writes down what it was asked, with or without the two optional calls. */
function recorded<Row extends { id: number }>(rows: Row[], has: { findMany?: boolean; count?: boolean } = {}) {
  const calls: Call[] = []
  const memory = memorySource<Row, never>(rows, 'id' as keyof Row & string, () => {
    throw new Error('not saved in this test')
  })
  const source: DataSource<Row, never> = {
    list: (query, context) => (calls.push(['list', query, context]), memory.list(query, context)),
    find: memory.find,
    create: memory.create,
    update: memory.update,
    delete: memory.delete,
    ...(has.findMany
      ? {
          findMany: (ids: string[], context: SourceContext) => (
            calls.push(['findMany', ids, context]),
            memory.findMany!(ids, context)
          ),
        }
      : {}),
    ...(has.count
      ? { count: (context: SourceContext) => (calls.push(['count', context]), memory.count!(context)) }
      : {}),
  }

  return { source, calls }
}

const categories = (source: DataSource<Category, never>) =>
  defineResource<Category>()({
    name: 'categories',
    key: 'id',
    title: 'name',
    source: source as DataSource<Category, z.infer<typeof form>>,
    table: (col) => [col.text('name')],
    form,
  })

const products = (rows: Product[], perPage = 10) =>
  defineResource<Product>()({
    name: 'products',
    key: 'id',
    title: 'name',
    source: memorySource<Product, z.infer<typeof productForm>>(rows, 'id', (id, values) => ({
      id,
      secondId: null,
      ...values,
    })),
    table: (col) => [
      col.text('name'),
      col.relation('categoryId', 'categories'),
      col.relation('secondId', 'categories'),
    ],
    form: productForm,
    fields: { categoryId: { relation: 'categories' } },
    perPage,
  })

const visit = <T>(url: string, run: () => Promise<T>) =>
  withRequest(new Request(`http://panel.test${url}`), () => withCache(run))

/** What a page hands a piece of the theme. */
const inside = <P>(url: string, page: unknown, piece: unknown): Promise<P> => visit(url, () => handed<P>(piece, page))

const search = (page = 1) => Promise.resolve({ dir: 'asc' as const, page })

/** The table's rows as the theme is given them. */
const tableOf = (panel: ReturnType<typeof definePanel>, page = 1) =>
  inside<TableProps>(
    `${panel.path}/products`,
    // As an element, as a page holds it: the section's own boundary is the engine's.
    createElement(panel.Table as (props: Record<string, unknown>) => null, {
      params: Promise.resolve({ resource: 'products' }),
      searchParams: search(page),
    }),
    theme.Table,
  )

const dashboardOf = (panel: ReturnType<typeof definePanel>) =>
  inside<DashboardProps>(panel.path, panel.Dashboard(), theme.Dashboard)

describe('a relation column', () => {
  const rows = (): Product[] => [
    { id: 1, name: 'Lamp', categoryId: 1, secondId: 3 },
    { id: 2, name: 'Bulb', categoryId: 1, secondId: null },
    { id: 3, name: 'Stool', categoryId: 3, secondId: 1 },
    // On the second page of two: a table page never asks for its category.
    { id: 4, name: 'Bench', categoryId: 2, secondId: null },
  ]

  test('asks a source that can find many for the rows its page names, once, and shows their titles', async () => {
    const { source, calls } = recorded(seed(), { findMany: true })
    const panel = definePanel({ theme, path: '/s-many', resources: [products(rows(), 3), categories(source)] })
    const table = await tableOf(panel)

    // Two columns name categories, and one call answers both: 1 and 3, not 2 or 4.
    expect(calls).toHaveLength(1)
    expect(calls[0]![0]).toBe('findMany')
    expect([...(calls[0]![1] as string[])].sort()).toEqual(['1', '3'])
    expect(calls[0]![2]).toEqual({ tenant: null, timeZone: 'UTC' })
    expect(table.rows.map((row) => row.values)).toEqual([
      { name: 'Lamp', categoryId: 'Lighting', secondId: 'Chairs' },
      { name: 'Bulb', categoryId: 'Lighting', secondId: null },
      { name: 'Stool', categoryId: 'Chairs', secondId: 'Lighting' },
    ])
    expect(table.rows[0]!.cells).toMatchObject({ categoryId: 'Lighting', secondId: 'Chairs' })

    calls.length = 0
    expect((await tableOf(panel, 2)).rows.map((row) => row.values)).toEqual([
      { name: 'Bench', categoryId: 'Desks', secondId: null },
    ])
    expect(calls).toEqual([['findMany', ['2'], { tenant: null, timeZone: 'UTC' }]])
  })

  test('whose page names no row asks a source that can find many nothing', async () => {
    const { source, calls } = recorded(seed(), { findMany: true })
    const panel = definePanel({
      theme,
      path: '/s-none',
      resources: [products([{ id: 1, name: 'Lamp', categoryId: null, secondId: null }]), categories(source)],
    })

    expect((await tableOf(panel)).rows.map((row) => row.values)).toEqual([
      { name: 'Lamp', categoryId: null, secondId: null },
    ])
    expect(calls).toEqual([])
  })

  test('lists a source that cannot find many whole, once, as it did before', async () => {
    const { source, calls } = recorded(seed())
    const panel = definePanel({ theme, path: '/s-list', resources: [products(rows(), 3), categories(source)] })
    const table = await tableOf(panel)

    expect(calls).toEqual([
      ['list', { dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, { tenant: null, timeZone: 'UTC' }],
    ])
    expect(table.rows.map((row) => row.values)).toEqual([
      { name: 'Lamp', categoryId: 'Lighting', secondId: 'Chairs' },
      { name: 'Bulb', categoryId: 'Lighting', secondId: null },
      { name: 'Stool', categoryId: 'Chairs', secondId: 'Lighting' },
    ])

    // And listed even when the page names nothing, as before.
    const bare = recorded(seed())
    const empty = definePanel({
      theme,
      path: '/s-list-0',
      resources: [products([{ id: 1, name: 'Lamp', categoryId: null, secondId: null }]), categories(bare.source)],
    })

    await tableOf(empty)
    expect(bare.calls.map(([call]) => call)).toEqual(['list'])
  })

  test("is found as the visitor: their tenant is told, and another tenant's row keeps its id", async () => {
    const asked: Record<string, Call[]> = {}
    const source = perTenant((tenant) => {
      const { source: made, calls } = recorded<Category>(
        tenant === 'acme' ? [{ id: 1, name: 'Lighting' }] : [{ id: 2, name: 'Desks' }],
        { findMany: true },
      )

      asked[tenant] = calls

      return made
    })
    const panel = definePanel({
      theme,
      path: '/s-tenant',
      // The second names Globex's category from an Acme session.
      resources: [products([{ id: 1, name: 'Lamp', categoryId: 1, secondId: 2 }]), categories(source)],
      tenancy: { tenants: () => [acme, globex], current: () => acme, switch: () => {} },
    })

    expect((await tableOf(panel)).rows.map((row) => row.values)).toEqual([
      { name: 'Lamp', categoryId: 'Lighting', secondId: 2 },
    ])
    expect(asked.acme!.map(([call, , context]) => [call, context])).toEqual([
      ['findMany', { tenant: acme, timeZone: 'UTC' }],
    ])
    expect(asked.globex).toBeUndefined()
  })

  test("through perTenant lists a tenant's source that cannot find many whole, as it did before", async () => {
    const calls: Call[] = []
    const source = perTenant(() => {
      const made = recorded<Category>(seed())

      made.calls.push = (...items) => calls.push(...items)

      return made.source
    })
    const panel = definePanel({
      theme,
      path: '/s-tenant-list',
      resources: [products([{ id: 1, name: 'Lamp', categoryId: 1, secondId: null }]), categories(source)],
      tenancy: { tenants: () => [acme], current: () => acme, switch: () => {} },
    })

    expect((await tableOf(panel)).rows.map((row) => row.values)).toEqual([
      { name: 'Lamp', categoryId: 'Lighting', secondId: null },
    ])
    expect(calls).toEqual([
      ['list', { dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, { tenant: acme, timeZone: 'UTC' }],
    ])
  })

  test("leaves the form's select the whole list, from a source that can find many too", async () => {
    const { source, calls } = recorded(seed(), { findMany: true })
    const drawn: Field[][] = []
    const reading: AdminTheme = { ...theme, Form: (props) => (drawn.push(props.fields), null) }
    const panel = definePanel({ theme: reading, path: '/s-form', resources: [products([]), categories(source)] })
    await visit('/s-form/products/new', () =>
      draw(
        panel.Create({
          params: Promise.resolve({ resource: 'products' }),
          searchParams: Promise.resolve(undefined as never),
        }),
      ),
    )

    expect(drawn[0]!.find((field) => field.name === 'categoryId')!.options).toEqual([
      { value: '1', label: 'Lighting' },
      { value: '2', label: 'Desks' },
      { value: '3', label: 'Chairs' },
      { value: '4', label: 'Rugs' },
    ])
    expect(calls.map(([call]) => call)).toEqual(['list'])
  })
})

describe('the dashboard', () => {
  const things = (source: DataSource<Category, never>, name = 'categories') => ({ ...categories(source), name })

  test('asks a source that can count how many, and lists nothing', async () => {
    const { source, calls } = recorded(seed(), { count: true })
    const panel = definePanel({ theme, path: '/s-count', resources: [categories(source)] })

    expect((await dashboardOf(panel)).counts.map(({ name, total }) => [name, total])).toEqual([['categories', 4]])
    expect(calls).toEqual([['count', { tenant: null, timeZone: 'UTC' }]])
  })

  test('asks a source that cannot count for a page of one and reads its total, as it did before', async () => {
    const { source, calls } = recorded(seed())
    const panel = definePanel({ theme, path: '/s-total', resources: [categories(source)] })

    expect((await dashboardOf(panel)).counts.map(({ name, total }) => [name, total])).toEqual([['categories', 4]])
    expect(calls).toEqual([
      ['list', { dir: 'asc', page: 1, perPage: 1, filters: {}, searchable: [] }, { tenant: null, timeZone: 'UTC' }],
    ])
  })

  test('counts as the visitor, in their tenant', async () => {
    const asked: Record<string, Call[]> = {}
    const source = perTenant((tenant) => {
      const { source: made, calls } = recorded<Category>(tenant === 'acme' ? seed() : [], { count: true })

      asked[tenant] = calls

      return made
    })
    const panel = definePanel({
      theme,
      path: '/s-count-tenant',
      resources: [categories(source)],
      tenancy: { tenants: () => [acme, globex], current: () => acme, switch: () => {} },
    })

    expect((await dashboardOf(panel)).counts[0]!.total).toBe(4)
    expect(asked).toEqual({ acme: [['count', { tenant: acme, timeZone: 'UTC' }]] })
  })

  test("through perTenant asks a tenant's source that cannot count for a page of one, as it did before", async () => {
    const calls: Call[] = []
    const source = perTenant(() => {
      const made = recorded<Category>(seed())

      made.calls.push = (...items) => calls.push(...items)

      return made.source
    })
    const panel = definePanel({
      theme,
      path: '/s-total-tenant',
      resources: [categories(source)],
      tenancy: { tenants: () => [acme], current: () => acme, switch: () => {} },
    })

    expect((await dashboardOf(panel)).counts[0]!.total).toBe(4)
    expect(calls).toEqual([
      ['list', { dir: 'asc', page: 1, perPage: 1, filters: {}, searchable: [] }, { tenant: acme, timeZone: 'UTC' }],
    ])
  })

  test('shows a dash for a count that fails or cannot be said, and still draws the rest', async () => {
    const logged = console.error
    const failing: DataSource<Category, never> = {
      ...recorded(seed()).source,
      count: () => Promise.reject(new Error('down')),
    }
    const unsure: DataSource<Category, never> = { ...recorded(seed()).source, count: async () => null }
    const panel = definePanel({
      theme,
      path: '/s-count-down',
      resources: [
        things(failing, 'failing'),
        things(unsure, 'unsure'),
        things(recorded(seed(), { count: true }).source, 'counted'),
      ],
    })

    console.error = () => {}

    try {
      expect((await dashboardOf(panel)).counts.map(({ name, total }) => [name, total])).toEqual([
        ['failing', null],
        ['unsure', null],
        ['counted', 4],
      ])
    } finally {
      console.error = logged
    }
  })
})

describe('a source that wraps another', () => {
  const none = { tenant: null }

  test('memorySource finds many by key, leaving out what it does not have, and counts its rows', async () => {
    const source = memorySource<Category, { name: string }>(seed(), 'id', (id, values) => ({ id, ...values }))

    expect(await source.findMany!(['3', '1', '9'], none)).toEqual([
      { id: 1, name: 'Lighting' },
      { id: 3, name: 'Chairs' },
    ])
    expect(await source.findMany!([], none)).toEqual([])
    expect(await source.count!(none)).toBe(4)

    await source.delete('1', none)
    expect(await source.count!(none)).toBe(3)
  })

  test('passes on the calls its source has, and offers none it has not: a resource saved by a blueprint, and pages', async () => {
    const page = { id: 1, slug: 'home', title: 'Home', description: '', published: true, blocks: [] }
    const text = defineBlock({ name: 'text', form: z.object({ text: z.string() }), render: () => null })
    const saved = (name: string) => defineBlueprint({ name, form, handle: () => {}, update: () => {} })

    for (const wrap of [
      (source: DataSource<Category, never>, name: string) =>
        defineResource<Category>()({ name, key: 'id', title: 'name', source, table: () => [], form: saved(name) })
          .source,
      (source: DataSource<Category, never>, name: string) =>
        definePages({ name, source: source as never, blocks: [text] }).resource.source,
    ]) {
      const full = recorded([page] as never[], { findMany: true, count: true })
      const wrapped = wrap(full.source, 's-wrapped')
      const plain = wrap(recorded([page] as never[]).source, 's-plain')

      expect(await wrapped.findMany!(['1'], none)).toEqual([page] as never[])
      expect(await wrapped.count!(none)).toBe(1)
      expect(full.calls.map(([call]) => call)).toEqual(['findMany', 'count'])
      expect(plain.findMany).toBeUndefined()
      expect(plain.count).toBeUndefined()
    }
  })
})

describe("a table's delete", () => {
  const rows = (): Product[] => [
    { id: 1, name: 'Lamp', categoryId: 1, secondId: null },
    { id: 2, name: 'Bulb', categoryId: 1, secondId: null },
  ]

  test('is one action for the table, not one bound per row, and takes the row by its id', async () => {
    const { source } = recorded(seed())
    const resource = products(rows())
    const panel = definePanel({ theme, path: '/s-remove', resources: [resource, categories(source)] })
    const table = await tableOf(panel)

    expect(table.rows.map((row) => row.remove)).toEqual([true, true])
    expect(typeof table.remove).toBe('function')

    await table.remove!('2').catch(() => undefined)
    expect(await resource.source.find('2', { tenant: null })).toBeNull()
    expect(await resource.source.find('1', { tenant: null })).not.toBeNull()

    // An id is the visitor's to send: anything but a string deletes nothing.
    await table.remove!(1 as never).catch(() => undefined)
    expect(await resource.source.find('1', { tenant: null })).not.toBeNull()
  })
})
