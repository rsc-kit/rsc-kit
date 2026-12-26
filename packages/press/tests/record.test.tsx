// A record's page: its form to who may edit that record, its view to who may
// only look, and nothing to anyone else - with what may be done to it beside
// its heading, and the other resources' records that name it underneath. Each
// row is asked about on its own: a draft invoice is editable and a sent one is
// not, for the same visitor.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { FormProps, RecordButtonsProps, RelatedProps, TableProps, ViewProps } from '../src/admin/theme'
import { memorySource } from '../src/memory'
import { defineResource } from '../src/resource'
import type { RelatedRecords, Resource } from '../src/resource'
import { bulkRecords, deleteRecord, saveRecord } from './acting'
import { draw } from './draw'
import { theme } from './theme'

type Invoice = { id: number; number: string; status: 'draft' | 'sent'; customerId: number; total: number }
type Customer = { id: number; name: string }

const invoiceForm = z.object({
  number: z.string(),
  status: z.enum(['draft', 'sent']),
  customerId: z.number().int(),
  total: z.number(),
})

const seed = (): Invoice[] => [
  { id: 1, number: 'INV-1', status: 'draft', customerId: 1, total: 10 },
  { id: 2, number: 'INV-2', status: 'sent', customerId: 1, total: 20 },
  { id: 3, number: 'INV-3', status: 'sent', customerId: 2, total: 30 },
]

const draft = (_: unknown, invoice: Invoice) => invoice.status === 'draft'

const invoicesOf = (extra: Record<string, unknown> = {}) =>
  defineResource<Invoice>()({
    name: 'invoices',
    key: 'id',
    title: 'number',
    source: memorySource<Invoice, z.infer<typeof invoiceForm>>(seed(), 'id', (id, values) => ({ id, ...values })),
    table: (col) => [col.text('number'), col.badge('status'), col.relation('customerId', 'customers')],
    fields: { customerId: { relation: 'customers' } },
    filters: [{ key: 'customerId', type: 'relation' }],
    form: invoiceForm,
    ...extra,
  }) as Resource

const customersOf = (extra: Record<string, unknown> = {}) =>
  defineResource<Customer>()({
    name: 'customers',
    key: 'id',
    title: 'name',
    source: memorySource<Customer, { name: string }>(
      [
        { id: 1, name: 'Ada' },
        { id: 2, name: 'Lin' },
      ],
      'id',
      (id, values) => ({ id, ...values }),
    ),
    table: (col) => [col.text('name')],
    form: z.object({ name: z.string() }),
    ...extra,
  }) as Resource

let count = 0

function shop(resources: Resource[], authorize?: Parameters<typeof definePanel>[0]['authorize']) {
  const path = `/record${count++}`
  const drawn = {
    forms: [] as FormProps[],
    views: [] as ViewProps[],
    buttons: [] as RecordButtonsProps[],
    related: [] as RelatedProps[],
    tables: [] as TableProps[],
  }
  const into =
    <T,>(list: T[]) =>
    (props: T) => (list.push(props), null)
  const panel = definePanel({
    theme: {
      ...theme,
      Form: into(drawn.forms),
      View: into(drawn.views),
      RecordButtons: into(drawn.buttons),
      Related: into(drawn.related),
      Table: into(drawn.tables),
      Cell: ({ value }: { value: unknown }) => String(value) as never,
    },
    path,
    resources,
    ...(authorize ? { authorize } : {}),
  })

  return { path, panel, drawn }
}

const visit = <T,>(url: string, run: () => Promise<T>) =>
  withResponseDraft(() => withRequest(new Request(`http://panel.test${url}`), () => withCache(run)))

const recordPage = ({ path, panel }: ReturnType<typeof shop>, resource: string, id: string) =>
  visit(`${path}/${resource}/${id}`, () =>
    draw(panel.Edit({ params: Promise.resolve({ resource, id }), searchParams: Promise.resolve(undefined as never) })),
  )

const opensPage = ({ path, panel }: ReturnType<typeof shop>, resource: string, id: string) =>
  visit(`${path}/${resource}/${id}`, async () => panel.middleware({ resource, id })).then(
    () => true,
    (error) => (isNotFoundSignal(error) ? false : Promise.reject(error)),
  )

async function tableOf({ path, panel, drawn }: ReturnType<typeof shop>, resource: string): Promise<TableProps> {
  await visit(`${path}/${resource}`, () =>
    draw(
      createElement(
        panel.Table as never,
        {
          params: Promise.resolve({ resource }),
          searchParams: Promise.resolve({ dir: 'asc', page: 1 }),
        } as never,
      ),
    ),
  )

  return drawn.tables.at(-1)!
}

const titles = async (resource: Resource) =>
  (
    await resource.source.list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, {
      tenant: null,
    } as never)
  ).rows.map((row) => (row as Invoice).number)

const post = (values: Record<string, string>) => {
  const data = new FormData()

  for (const [key, value] of Object.entries(values)) data.append(key, value)

  return data
}

describe('who may edit and delete, asked about each record', () => {
  test('the table offers each row what may be done to it, and Delete in bulk where any may go', async () => {
    const at = shop([customersOf(), invoicesOf({ can: { update: draft, delete: draft } })])
    const table = await tableOf(at, 'invoices')

    expect(table.rows.map((row) => [row.id, row.edit !== undefined, row.remove === true])).toEqual([
      ['1', true, true],
      ['2', false, false],
      ['3', false, false],
    ])
    expect(table.remove).toBeDefined()
    expect(table.bulk?.actions.map((action) => action.name)).toEqual(['delete'])
  })

  test('the action asks again about the row it found', async () => {
    const invoices = invoicesOf({ can: { update: draft, delete: draft } })
    const { path } = shop([customersOf(), invoices])
    const values = { number: 'X', status: 'draft', customerId: '1', total: '1' }

    await expect(visit(path, () => saveRecord(path, 'invoices', '2', post(values)))).rejects.toThrow(
      'not allowed to edit invoices',
    )
    await expect(visit(path, () => deleteRecord(path, 'invoices', 'list', '2'))).rejects.toThrow(
      'not allowed to delete invoices',
    )
    expect(await titles(invoices)).toEqual(['INV-1', 'INV-2', 'INV-3'])

    await visit(path, () => deleteRecord(path, 'invoices', 'list', '1'))
    expect(await titles(invoices)).toEqual(['INV-2', 'INV-3'])
  })

  test('a bulk delete leaves the rows it may not take, and is refused when it may take none', async () => {
    const invoices = invoicesOf({ can: { delete: draft } })
    const { path } = shop([customersOf(), invoices])

    await expect(visit(path, () => bulkRecords(path, 'invoices', 'delete', ['2', '3']))).rejects.toThrow(
      'not allowed to delete invoices',
    )
    await visit(path, () => bulkRecords(path, 'invoices', 'delete', ['1', '2']))
    expect(await titles(invoices)).toEqual(['INV-2', 'INV-3'])
  })
})

describe("a record's view", () => {
  test('is drawn where the form would be, for a record this visitor may not edit', async () => {
    const at = shop([customersOf(), invoicesOf({ can: { update: draft }, view: true })])

    await recordPage(at, 'invoices', '2')
    expect(at.drawn.forms).toEqual([])
    expect(at.drawn.views[0]!.entries.map((entry) => entry.label)).toEqual(['Number', 'Status', 'Customer'])

    await recordPage(at, 'invoices', '1')
    expect(at.drawn.forms).toHaveLength(1)
    expect(at.drawn.views).toHaveLength(1)

    const table = await tableOf(at, 'invoices')

    expect(table.rows.map((row) => [row.edit, row.view])).toEqual([
      [`${at.path}/invoices/1`, undefined],
      [undefined, `${at.path}/invoices/2`],
      [undefined, `${at.path}/invoices/3`],
    ])
  })

  test('is a 404 without one, and for a record that is not there', async () => {
    const without = shop([customersOf(), invoicesOf({ can: { update: draft } })])
    const having = shop([customersOf(), invoicesOf({ can: { update: draft }, view: true })])

    expect(await opensPage(without, 'invoices', '1')).toBe(true)
    expect(await opensPage(without, 'invoices', '2')).toBe(false)
    expect(await opensPage(having, 'invoices', '2')).toBe(true)
    expect(await opensPage(having, 'invoices', '99')).toBe(false)
  })

  test('shows what it is told to, and a read-only resource may have one', async () => {
    const at = shop([
      customersOf(),
      invoicesOf({
        readOnly: true,
        view: {
          show: (col: any) => [col.text('number'), col.text('total').label('Amount')],
        },
      }),
    ])

    await recordPage(at, 'invoices', '3')
    expect(at.drawn.views[0]!.entries.map((entry) => entry.label)).toEqual(['Number', 'Amount'])
  })

  test('leaves a value that is not there empty, whatever its format', async () => {
    const at = shop([
      customersOf(),
      invoicesOf({
        readOnly: true,
        view: {
          show: (col: any) => [col.date('paidOn'), col.money('refunded'), col.badge('flag'), col.boolean('late')],
        },
      }),
    ])

    await recordPage(at, 'invoices', '3')
    const [paidOn, refunded, flag, late] = at.drawn.views[0]!.entries.map((entry) => entry.value)

    expect([paidOn, refunded, flag]).toEqual([null, null, null])
    expect(late).not.toBeNull()
  })

  test('has the content of its own under the form and under the values, told which', async () => {
    const asked: [string, boolean][] = []
    const at = shop([
      customersOf(),
      invoicesOf({
        can: { update: draft },
        view: true,
        content: async ({ record, editing }: { record: Invoice; editing: boolean }) => {
          asked.push([record.number, editing])

          return `Paid by ${record.customerId}`
        },
      }),
    ])

    await recordPage(at, 'invoices', '1')
    await recordPage(at, 'invoices', '2')
    expect(asked).toEqual([
      ['INV-1', true],
      ['INV-2', false],
    ])
    expect(() => invoicesOf({ view: { content: () => null } as never })).toThrow('view has no content')
    expect(() => invoicesOf({ content: 'words' as never })).toThrow('content is a function')
  })

  test('may not show a secret field', () => {
    expect(() =>
      invoicesOf({
        fields: { number: { type: 'secret' } },
        filters: [],
        title: 'id',
        table: (col: any) => [col.badge('status')],
        view: { show: (col: any) => [col.text('number')] },
      }),
    ).toThrow('number is a secret field')
  })
})

describe("a record's actions, on its page", () => {
  const void_ = {
    name: 'void',
    label: 'Void',
    when: (invoice: Invoice) => invoice.status === 'sent',
    run: () => 'Voided.',
  }

  test('are the ones its row is offered, with Delete for who may', async () => {
    const at = shop([customersOf(), invoicesOf({ view: true, can: { delete: draft }, rowActions: [void_] })])

    await recordPage(at, 'invoices', '2')
    expect(at.drawn.buttons[0]!.actions?.actions.map((action) => action.name)).toEqual(['void'])
    expect(at.drawn.buttons[0]!.remove).toBeUndefined()

    await recordPage(at, 'invoices', '1')
    expect(at.drawn.buttons[1]!.actions).toBeUndefined()
    expect(at.drawn.buttons[1]!.remove).toBeDefined()
  })

  test('a delete from it goes to the list, and so does an action that took the record away', async () => {
    const invoices = invoicesOf({
      rowActions: [
        {
          name: 'move',
          label: 'Move',
          run: (row: Invoice) => void invoices.source.delete(String(row.id), { tenant: null } as never),
        },
        void_,
      ],
    }) as Resource
    const at = shop([customersOf(), invoices])
    const sentTo = async (run: () => Promise<unknown>) => {
      try {
        const answer = (await visit(at.path, run)) as { serverError?: string } | undefined

        return answer?.serverError ?? null
      } catch (error) {
        return (error as { location?: string }).location ?? String(error)
      }
    }

    await recordPage(at, 'invoices', '1')
    expect(await sentTo(() => at.drawn.buttons[0]!.remove!('1'))).toBe(`${at.path}/invoices`)
    expect(await sentTo(() => at.drawn.buttons[0]!.actions!.run('void', '2'))).toBeNull()
    expect(await sentTo(() => at.drawn.buttons[0]!.actions!.run('move', '2'))).toBe(`${at.path}/invoices`)
    expect(await titles(invoices)).toEqual(['INV-3'])
  })
})

describe('related records', () => {
  const related = (extra: Partial<RelatedRecords> = {}) => ({
    related: [{ resource: 'invoices', by: 'customerId', ...extra }],
  })

  for (const mode of ['client', 'server'] as const) {
    test(`are the ones that name this record, from a ${mode} resource`, async () => {
      const at = shop([customersOf(related({ limit: 1 })), invoicesOf({ mode })])

      await recordPage(at, 'customers', '1')

      const [drawn] = at.drawn.related

      expect(drawn!.title).toBe('Invoices')
      expect(drawn!.rows.map((row) => [row.id, row.href])).toEqual([['1', `${at.path}/invoices/1`]])
      expect(drawn!.total).toBe(2)
      // The column saying whose they are says the same on each.
      expect(drawn!.columns.map((column) => column.key)).toEqual(['number', 'status'])
      expect(drawn!.all).toBe(`${at.path}/invoices?customerId=1`)
      expect(drawn!.create).toBe(`${at.path}/invoices/new?customerId=1`)
    })
  }

  test('say nothing of a resource the visitor may not see', async () => {
    const at = shop([customersOf(related()), invoicesOf()], (_, ask) => ask?.resource !== 'invoices')

    await recordPage(at, 'customers', '1')
    expect(at.drawn.forms).toHaveLength(1)
    expect(at.drawn.related).toEqual([])
  })

  test('New starts with this record chosen, and a url chooses nothing that is not offered', async () => {
    const at = shop([customersOf(), invoicesOf()])
    const starting = async (search: Record<string, string>) => {
      await visit(`${at.path}/invoices/new`, () =>
        draw(
          at.panel.Create({
            params: Promise.resolve({ resource: 'invoices' }),
            searchParams: Promise.resolve(search as never),
          }),
        ),
      )

      return at.drawn.forms.at(-1)!.values
    }

    expect(await starting({ customerId: '2', number: 'typed for you' })).toEqual({ customerId: '2' })
    expect(await starting({ customerId: '99' })).toEqual({})
  })

  test('name a resource of the panel, and one that pages on the server needs the filter', async () => {
    expect(() => shop([customersOf(related({ resource: 'orders' }))])).toThrow(
      "customers's related orders is not a resource of this panel",
    )

    const at = shop([customersOf(related()), invoicesOf({ mode: 'server', filters: [] })])

    await expect(recordPage(at, 'customers', '1')).rejects.toThrow('needs that filter')
  })
})
