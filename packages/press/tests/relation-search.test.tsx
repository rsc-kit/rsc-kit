// A relation to a resource with more rows than a select should hold. The form
// is sent the first ones and the ones it already holds, and searches the rest
// on the server as the visitor types: for whoever may fill in that form, and
// only the rows that field offers.

import { describe, expect, test } from 'bun:test'
import * as z from 'zod'
import { isActionValidationError } from '@rsc-kit/core/action'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { FormProps, TableProps } from '../src/admin/theme'
import { memorySource } from '../src/memory'
import { defineResource } from '../src/resource'
import type { ListQuery, OfferedChoices, Resource } from '../src/resource'
import * as acting from './acting'
import { draw } from './draw'
import { theme } from './theme'

type Customer = { id: number; name: string; region: string }
type Order = { id: number; number: string; customerId: number; lines?: { customerId: number }[] }

const customersOf = (many: number, asked: ListQuery[] = [], extra: Record<string, unknown> = {}) => {
  const source = memorySource<Customer, Omit<Customer, 'id'>>(
    Array.from({ length: many }, (_, index) => ({
      id: index + 1,
      name: `Customer ${index + 1}`,
      region: index % 2 === 0 ? 'eu' : 'us',
    })),
    'id',
    (id, values) => ({ id, ...values }),
  )

  return defineResource<Customer>()({
    name: 'customers',
    key: 'id',
    title: 'name',
    source: { ...source, list: (query, context) => (asked.push(query), source.list(query, context)) },
    table: (col) => [col.text('name').searchable()],
    filters: ['region'],
    form: z.object({ name: z.string(), region: z.enum(['eu', 'us']) }),
    ...extra,
  }) as Resource
}

const ordersOf = (extra: Record<string, unknown> = {}) =>
  defineResource<Order>()({
    name: 'orders',
    key: 'id',
    title: 'number',
    source: memorySource<Order, Omit<Order, 'id'>>(
      [{ id: 1, number: 'O-1', customerId: 180, lines: [{ customerId: 190 }] }],
      'id',
      (id, values) => ({ id, ...values }),
    ),
    table: (col) => [col.text('number'), col.relation('customerId', 'customers')],
    filters: [{ key: 'customerId', type: 'relation' }],
    form: z.object({
      number: z.string(),
      customerId: z.number().int(),
      lines: z.array(z.object({ customerId: z.number().int() })).optional(),
    }),
    fields: { customerId: { relation: 'customers' }, lines: { fields: { customerId: { relation: 'customers' } } } },
    ...extra,
  }) as Resource

// What each action answers: the wrappers in acting.ts resolve to unknown.
const relationChoices = async (...asked: Parameters<typeof acting.relationChoices>) =>
  (await acting.relationChoices(...asked)) as OfferedChoices
const actionChoices = async (...asked: Parameters<typeof acting.actionChoices>) =>
  (await acting.actionChoices(...asked)) as OfferedChoices
const filterChoices = async (...asked: Parameters<typeof acting.filterChoices>) =>
  (await acting.filterChoices(...asked)) as OfferedChoices

let count = 0

function shop(resources: Resource[]) {
  const path = `/search${count++}`
  const forms: FormProps[] = []
  const tables: TableProps[] = []
  const panel = definePanel({
    theme: {
      ...theme,
      Form: (props) => (forms.push(props), null),
      Table: (props) => (tables.push(props), null),
    },
    path,
    resources,
  })
  const visit = <T,>(at: string, page: () => T) =>
    withRequest(new Request(`http://panel.test${path}${at}`), () => withCache(() => draw(page() as never)))
  const params = <T extends object>(more: T) => Promise.resolve({ resource: 'orders', ...more })

  return {
    path,
    create: async (search: Record<string, string> = {}) => {
      await visit('/orders/new', () =>
        panel.Create({ params: params({}), searchParams: Promise.resolve(search as never) }),
      )

      return forms.at(-1)!
    },
    edit: async (id: string) => {
      await visit(`/orders/${id}`, () =>
        panel.Edit({ params: params({ id }), searchParams: Promise.resolve(undefined as never) }),
      )

      return forms.at(-1)!
    },
    list: async (search: Record<string, string> = {}) => {
      await visit('/orders', () => panel.Index({ params: params({}), searchParams: Promise.resolve(search as never) }))

      return tables.at(-1)!
    },
  }
}

const field = (form: FormProps, name: string) => form.fields.find((one) => one.name === name)!
const asking = (q: string, more: { values?: string[]; picked?: string[] } = {}) => ({
  q,
  values: [],
  picked: [],
  ...more,
})

describe('a relation to a resource with many rows', () => {
  test('sends the first ones, and a way to search the rest', async () => {
    const asked: ListQuery[] = []
    const { path, create } = shop([customersOf(200, asked), ordersOf()])
    const customer = field(await create(), 'customerId')

    expect(customer.options).toHaveLength(50)
    expect(customer.more).toBe(true)
    expect(asked.every((query) => query.perPage === 50)).toBe(true)

    const { options } = await relationChoices(path, 'orders', 'customerId', null, asking('customer 17'))

    expect(options.map((option) => option.label)).toEqual([
      'Customer 17',
      ...Array.from({ length: 10 }, (_, index) => `Customer ${170 + index}`),
    ])
  })

  test('is a plain select while they fit in one', async () => {
    const { create } = shop([customersOf(50), ordersOf()])
    const customer = field(await create(), 'customerId')

    expect(customer.options).toHaveLength(50)
    expect(customer.more).toBeUndefined()
    expect(customer.fetchChoices).toBeUndefined()
  })

  test('sends every row where the resource has nothing to search by, or is loaded whole', async () => {
    const bare = shop([customersOf(200, [], { table: (col: any) => [col.text('name')] }), ordersOf()])
    const whole = shop([customersOf(200, [], { mode: 'client' }), ordersOf()])

    expect(field(await bare.create(), 'customerId').options).toHaveLength(200)
    expect(field(await whole.create(), 'customerId').options).toHaveLength(200)
  })

  test('is offered what the record holds, wherever that is in the list', async () => {
    const form = await shop([customersOf(200), ordersOf()]).edit('1')
    const nested = field(form, 'lines').blocks![0]!.fields[0]!

    expect(field(form, 'customerId').options!.some((option) => option.label === 'Customer 180')).toBe(true)
    expect(nested.options!.some((option) => option.label === 'Customer 190')).toBe(true)
  })

  test('is searched inside a list too', async () => {
    const { path, create } = shop([customersOf(200), ordersOf()])
    const lines = field(await create(), 'lines')

    expect(lines.blocks![0]!.fields[0]!.more).toBe(true)

    const at = `lines.${lines.blocks![0]!.name}.customerId`

    expect((await relationChoices(path, 'orders', at, null, asking('Customer 199'))).options).toEqual([
      { value: '199', label: 'Customer 199' },
    ])
    await expect(relationChoices(path, 'orders', 'lines.nope.customerId', null, asking(''))).rejects.toThrow(
      'has no relation lines.nope.customerId',
    )
  })

  test('is prefilled from the url with a row past the first ones, and not with one that is not there', async () => {
    const { create } = shop([customersOf(200), ordersOf()])

    expect((await create({ customerId: '180' })).values).toEqual({ customerId: '180' })
    expect((await create({ customerId: '999' })).values).toEqual({})
  })

  test('names a value it was opened with, only if the visitor could pick it', async () => {
    const { path } = shop([customersOf(200), ordersOf()])
    const { options } = (await relationChoices(
      path,
      'orders',
      'customerId',
      null,
      asking('Customer 7', { picked: ['180', '999'] }),
    ))!

    expect(options[0]).toEqual({ value: '180', label: 'Customer 180' })
    expect(options.some((option) => option.value === '999')).toBe(false)
  })

  test('narrowed by another field, is searched among the rows that field leaves', async () => {
    const narrowed = ordersOf({
      form: z.object({ number: z.string(), region: z.enum(['eu', 'us']), customerId: z.number().int() }),
      fields: { customerId: { relation: 'customers', where: { region: 'region' } } },
    })
    const { path } = shop([customersOf(200), narrowed])
    const ask = async (q: string, region: string, picked: string[] = []) =>
      (await relationChoices(path, 'orders', 'customerId', null, asking(q, { values: [region], picked })))!

    expect(await ask('', 'eu')).toMatchObject({ more: true })
    expect((await ask('Customer 18', 'us')).options.every((option) => Number(option.value) % 2 === 0)).toBe(true)
    // 180 is in the us: it is not offered for the eu, held or not.
    expect((await ask('Customer 1', 'eu', ['180'])).options.some((option) => option.value === '180')).toBe(false)
    expect(await ask('Customer', '')).toEqual({ options: [], more: false })
  })

  test('is searched only by who may fill in the form', async () => {
    const { path } = shop([customersOf(200), ordersOf({ can: { create: false, update: false } })])

    await expect(relationChoices(path, 'orders', 'customerId', null, asking('a'))).rejects.toThrow('not allowed')
    await expect(relationChoices(path, 'orders', 'customerId', '1', asking('a'))).rejects.toThrow('not allowed')
  })
})

describe("a table's relation filter", () => {
  test('sends the first rows and the one chosen, and searches the rest', async () => {
    const { path, list } = shop([customersOf(200), ordersOf()])
    const [filter] = (await list({ customerId: '180' })).filters

    expect(filter).toMatchObject({ type: 'select', more: true })
    expect(filter!.type === 'select' && filter!.options[0]).toEqual({ value: '180', label: 'Customer 180' })
    expect((await filterChoices(path, 'orders', 'customerId', asking('Customer 199'))).options).toHaveLength(1)
    await expect(filterChoices(path, 'orders', 'number', asking(''))).rejects.toThrow('has no relation filter number')
  })

  test('of a table in the browser is sent every row, since the browser matches their titles', async () => {
    const { list } = shop([customersOf(200), ordersOf({ mode: 'client' })])
    const [filter] = (await list()).filters

    expect(filter!.type === 'select' && filter!.options).toHaveLength(200)
  })
})

describe("a row action's relation", () => {
  const reassign = (can?: boolean) =>
    ordersOf({
      rowActions: [
        {
          name: 'reassign',
          label: 'Reassign',
          input: z.object({ to: z.number().int() }),
          fields: { to: { relation: 'customers' } },
          ...(can === undefined ? {} : { can }),
          run: () => {},
        },
      ],
    })

  test('is searched by whoever may run it', async () => {
    const allowed = shop([customersOf(200), reassign()])
    const to = (await allowed.list()).rowActions!.actions[0]!.fields![0]!

    expect(to.more).toBe(true)
    expect(
      (await actionChoices(allowed.path, 'orders', 'row', 'reassign', 'to', asking('Customer 199'))).options,
    ).toHaveLength(1)

    const refused = shop([customersOf(200), reassign(false)])

    await expect(actionChoices(refused.path, 'orders', 'row', 'reassign', 'to', asking(''))).rejects.toThrow(
      'not allowed',
    )
  })
})

const typed = (values: Record<string, string>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(values)) data.append(name, value)

  return data
}

/** A save ends in redirect(), which throws its signal; a refusal is what its fields say. */
const refusal = (save: Promise<unknown>) =>
  save.then(
    () => null,
    (error: unknown) => (isActionValidationError(error) ? error.errors : null),
  )

describe("an action's relation held to the row it is run on", () => {
  const ran: unknown[] = []
  const movable = (to: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    ordersOf({
      rowActions: [
        {
          name: 'reassign',
          label: 'Reassign',
          input: z.object({ to: z.number().int(), region: z.string().optional() }),
          fields: {
            to: {
              relation: 'customers',
              only: (order: Order) => ({ region: order.customerId % 2 === 0 ? 'us' : 'eu' }),
              ...to,
            },
          },
          run: (order: Order, _: unknown, input: unknown) => void ran.push([order.id, input]),
          ...extra,
        },
      ],
    })
  const run = (path: string, to: string) =>
    acting.rowActionInput(path, 'orders', 'list', 'reassign', '1', typed({ to }))

  test('is asked for that row, and searched among its rows', async () => {
    const { path, list } = shop([customersOf(200), movable()])
    const to = (await list()).rowActions!.actions[0]!.fields![0]!
    const ask = (q: string, more: object = {}) =>
      actionChoices(path, 'orders', 'row', 'reassign', 'to', { ...asking(q), row: '1', ...more })

    expect(to).toMatchObject({ ofRow: true, options: [] })
    expect(to.only).toBeUndefined()
    // Order 1 is Customer 180's, of the us.
    const first = await ask('')

    expect(first.more).toBe(true)
    expect(first.options.every((option) => Number(option.value) % 2 === 0)).toBe(true)
    expect((await ask('Customer 199')).options).toEqual([])
    await expect(ask('', { row: '9' })).rejects.toThrow('no order 9')
  })

  test('of a resource loaded whole, is narrowed too', async () => {
    const { path } = shop([customersOf(6, [], { mode: 'client', filters: [] }), movable()])

    expect(
      (await actionChoices(path, 'orders', 'row', 'reassign', 'to', { ...asking(''), row: '1' })).options.map(
        (option) => option.value,
      ),
    ).toEqual(['2', '4', '6'])
  })

  test('refuses one of another row, and runs nothing', async () => {
    const { path } = shop([customersOf(200), movable()])

    ran.length = 0
    expect(await refusal(run(path, '181'))).toEqual({ to: ['Choose one of the listed customers.'] })
    expect(ran).toEqual([])
    expect(await refusal(run(path, '182'))).toBeNull()
    expect(ran).toEqual([[1, { to: 182 }]])
  })

  test('is refused where there is no row to ask', () => {
    const only = () => ({ region: 'eu' })

    expect(() => shop([customersOf(6), ordersOf({ fields: { customerId: { relation: 'customers', only } } })])).toThrow(
      "customerId's only is a function of a row",
    )
    expect(() =>
      ordersOf({
        resourceActions: [
          {
            name: 'invite',
            label: 'Invite',
            input: z.object({ to: z.number() }),
            fields: { to: { relation: 'customers', only } },
            run: () => {},
          },
        ],
      }),
    ).toThrow("to's only is a function of a row")
    expect(() => movable({ where: { region: 'region' } })).toThrow('use one')
  })

  test("a misspelt relation in an action's input fails at startup", () => {
    expect(() => shop([customersOf(6), movable({ relation: 'clients' })])).toThrow('orders relates to clients')
  })
})

describe('a relation held to a fixed value by only', () => {
  const eu = { fields: { customerId: { relation: 'customers', only: { region: 'eu' } } } }
  const refused = { customerId: ['Choose one of the listed customers.'] }
  const saved = (path: string, id: string | null, customerId: string) =>
    acting.saveRecord(path, 'orders', id, typed({ number: 'O-9', customerId }))

  test('is searched among the rows that hold it, however it is asked', async () => {
    const { path, create } = shop([customersOf(200), ordersOf(eu)])
    const field = (await create()).fields.find((candidate) => candidate.name === 'customerId')!

    expect(field.more).toBe(true)
    expect(field.options!.every((option) => Number(option.value) % 2 === 1)).toBe(true)
    expect(
      (await relationChoices(path, 'orders', 'customerId', null, asking('Customer 180', { picked: ['180'] })))!.options,
    ).toEqual([])
  })

  test('refuses a row that does not, but keeps the one a record already names', async () => {
    const { path } = shop([customersOf(200), ordersOf(eu)])

    expect(await refusal(saved(path, null, '180'))).toEqual(refused)
    expect(await refusal(saved(path, '1', '182'))).toEqual(refused)
    // Order 1 is Customer 180's, of the us.
    expect(
      (await relationChoices(path, 'orders', 'customerId', '1', asking('', { picked: ['180'] })))!.options[0],
    ).toEqual({ value: '180', label: 'Customer 180' })
    expect(await refusal(saved(path, '1', '180'))).toBeNull()
    expect(await refusal(saved(path, '1', '181'))).toBeNull()
    // It has let go of 180, so 180 is no longer its to keep.
    expect(await refusal(saved(path, '1', '180'))).toEqual(refused)
  })

  test('of a resource loaded whole, sends only those, and needs no filter', async () => {
    const { create } = shop([customersOf(6, [], { mode: 'client', filters: [] }), ordersOf(eu)])

    expect(
      (await create()).fields.find((field) => field.name === 'customerId')!.options!.map((option) => option.value),
    ).toEqual(['1', '3', '5'])
  })

  test('is refused at startup without the filter, or without a relation', () => {
    expect(() => shop([customersOf(6, [], { filters: [] }), ordersOf(eu)])).toThrow(
      "orders's customerId offers only some customers by region, so customers needs it as a filter",
    )
    expect(() => ordersOf({ fields: { number: { only: { region: 'eu' } } } })).toThrow(
      'the field number has only without a relation to narrow',
    )
  })
})
