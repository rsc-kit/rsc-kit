// What a new form starts with: the schema's defaults, and the rows a list wants.

import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { FormProps, IndexButtonsProps, TableProps } from '../src/admin/theme'
import type { Condition } from '../src/conditions'
import { defineBlueprint } from '../src/forms/blueprint'
import type { FormProps as BlueprintFormProps } from '../src/forms/theme'
import { defineBlock } from '../src/index'
import { memorySource } from '../src/memory'
import { defineResource, fieldsOf, rowsStarted, startsOf } from '../src/resource'
import { ResourceForm } from '../src/shadcn/resource-form'
import { draw } from './draw'
import { theme } from './theme'

const starts = (schema: z.ZodType, overrides = {}) => {
  const fields = rowsStarted(schema as never, fieldsOf(schema as never, overrides))

  return startsOf(schema as never, fields)
}

describe('what a new form starts with', () => {
  test('each default, wherever in the type it is said, and nothing for a field without one', () => {
    expect(
      starts(
        z.object({
          active: z.boolean().default(true),
          stock: z.number().default(0),
          currency: z.enum(['jmd', 'usd']).default('jmd'),
          tags: z.array(z.string()).default(['new']),
          note: z.string().nullable().default('hi'),
          within: z.string().default('in').nullable(),
          none: z.string().nullable().default(null),
          name: z.string(),
        }),
      ),
    ).toEqual({ active: true, stock: 0, currency: 'jmd', tags: ['new'], note: 'hi', within: 'in' })
  })

  test('a function is asked as the form is drawn, not when the resource is defined', () => {
    let day = '2026-01-01'
    const schema = z.object({ on: z.iso.date().default(() => day) })
    const fields = fieldsOf(schema)

    day = '2026-12-26'

    expect(startsOf(schema, fields)).toEqual({ on: '2026-12-26' })
  })

  test('a list starts with the rows it wants, each on its own defaults', () => {
    const price = z.object({ amount: z.number(), currency: z.enum(['jmd', 'usd']).default('jmd') })

    expect(
      starts(z.object({ prices: z.array(price).min(2), maybe: z.array(price).min(1).optional(), any: z.array(price) })),
    ).toEqual({ prices: [{ currency: 'jmd' }, { currency: 'jmd' }] })
    expect(
      starts(
        z.object({
          prices: z
            .array(price)
            .min(1)
            .default([{ amount: 5, currency: 'usd' }]),
        }),
      ),
    ).toEqual({
      prices: [{ amount: 5, currency: 'usd' }],
    })
  })

  test('a list required only sometimes starts with its rows when it is', () => {
    const schema = z.object({
      kind: z.enum(['one', 'many']).default('many'),
      items: z
        .array(z.object({ quantity: z.number().default(1) }))
        .min(1)
        .optional(),
    })
    const started = (required: Condition) => {
      const fields = fieldsOf(schema, { items: { required } })

      return startsOf(schema, rowsStarted(schema, fields)).items
    }

    expect(started({ editing: false })).toEqual([{ quantity: 1 }])
    expect(started({ when: 'kind', is: 'many' })).toEqual([{ quantity: 1 }])
    expect(started({ when: 'kind', is: 'one' })).toBeUndefined()
    expect(started({ editing: true })).toBeUndefined()
  })

  test("an object's, unless the object may be absent, which would no longer be", () => {
    const address = z.object({ city: z.string(), country: z.string().default('JM') })

    expect(starts(z.object({ home: address, work: address.optional() }))).toEqual({ 'home.country': 'JM' })
    expect(starts(z.object({ home: address.default({ city: 'Kingston', country: 'JM' }) }))).toEqual({
      'home.city': 'Kingston',
      'home.country': 'JM',
    })
  })

  test('never a write-only field, a secret, or a relation row the visitor is not offered', () => {
    const schema = z.object({
      key: z.string().default('sk_test'),
      pin: z.string().default('0000').meta({ writeOnly: true }),
      ownerId: z.number().default(1),
      editorId: z.number().default(9),
    })
    const fields = fieldsOf(schema, { key: { type: 'secret' } }).map((field) =>
      field.name.endsWith('Id') ? { ...field, relation: 'people', options: [{ value: '1', label: 'Ada' }] } : field,
    )

    expect(startsOf(schema, fields)).toEqual({ ownerId: 1 })
  })

  test('a select with a default has no None: there is always an answer to go back to', () => {
    const schema = z.object({
      currency: z.enum(['jmd', 'usd']).default('jmd'),
      tax: z.enum(['a', 'b']).nullable().default('a'),
      size: z.enum(['s', 'm']).optional(),
    })

    expect(fieldsOf(schema).map((field) => field.required)).toEqual([true, false, false])
  })
})

describe('a required select with no default', () => {
  const drawn = async (values: Record<string, unknown>) => {
    const fields = fieldsOf(z.object({ customerId: z.string() }), { customerId: { relation: 'customers' } }).map(
      (field) => ({
        ...field,
        options: [
          { value: 'a', label: 'Ada' },
          { value: 'g', label: 'Grace' },
        ],
      }),
    )
    const html = await renderToReadableStream(
      <ResourceForm action={async () => {}} fields={fields} values={values} record={null} submit="Save" />,
    )

    return new Response(html).text()
  }

  test('asks, rather than starting on its first option', async () => {
    const html = await drawn({})

    expect(html).toContain('Choose one')
    expect(html).not.toContain('value="a"')
  })

  test('starts on what it was given', async () => {
    const html = await drawn({ customerId: 'g' })

    expect(html).toContain('value="g"')
    expect(html).not.toContain('Choose one')
  })
})

describe('a row just added', () => {
  test('starts on its defaults, and an id made for each is left to the save', () => {
    const row = z.object({ id: z.string().default(() => crypto.randomUUID()), active: z.boolean().default(true) })
    const schema = z.object({ rows: z.array(row) })

    expect(rowsStarted(schema, fieldsOf(schema))[0]!.blocks![0]!.start).toEqual({ active: true })
  })

  test("a block starts on its own schema's", () => {
    const hero = defineBlock({
      name: 'hero',
      form: z.object({ heading: z.string(), wide: z.boolean().default(true) }),
      render: () => null,
    })
    const schema = z.object({ content: z.array(z.any()) })
    const fields = fieldsOf(schema, { content: { type: 'blocks', blocks: [hero] } } as never)

    expect(rowsStarted(schema, fields)[0]!.blocks![0]!.start).toEqual({ wide: true })
  })
})

type Product = { id: number; name: string; active: boolean; code?: string; prices: { amount: number }[] }

let panels = 0

function shop(record: Partial<Product> = {}) {
  const form = z.object({
    name: z.string(),
    active: z.boolean().default(true),
    code: z.string().default('NEW'),
    prices: z.array(z.object({ amount: z.number().default(5) })).min(1),
  })
  const hero = defineBlock({
    name: 'hero',
    form: z.object({ wide: z.boolean().default(true) }),
    render: () => null,
  })
  const path = `/defaults-${++panels}`
  const drawn: { form?: FormProps; buttons?: IndexButtonsProps; table?: TableProps } = {}
  const products = defineResource<Product>()({
    name: 'products',
    key: 'id',
    title: 'name',
    source: memorySource<Product, z.infer<typeof form>>(
      [{ id: 1, name: 'Lamp', active: false, code: 'OLD', prices: [], ...record }],
      'id',
      (id, values) => ({ id, ...values }),
    ),
    table: (col) => [col.text('name')],
    form,
    quickCreate: true,
    duplicate: { except: ['code'] },
    rowActions: [
      {
        name: 'refund',
        label: 'Refund',
        input: z.object({ notify: z.boolean().default(true) }),
        run: async () => {},
      },
    ],
  })
  const page = defineResource<{ id: number; title: string }>()({
    name: 'pages',
    key: 'id',
    title: 'title',
    source: memorySource<{ id: number; title: string }, { title: string }>([], 'id', (id, values) => ({
      id,
      ...values,
    })),
    table: (col) => [col.text('title')],
    form: z.object({ title: z.string(), content: z.array(z.any()) }),
    fields: { content: { type: 'blocks', blocks: [hero] } },
  })
  const panel = definePanel({
    theme: {
      ...theme,
      Form: (props) => ((drawn.form = props), null),
      IndexButtons: (props) => ((drawn.buttons = props), null),
      Table: (props) => ((drawn.table = props), null),
    },
    path,
    resources: [products, page],
  })
  const open = async (Page: unknown, url: string, params: object, search?: object) => {
    const element = (Page as (props: unknown) => unknown)({
      params: Promise.resolve(params),
      searchParams: Promise.resolve(search),
    })

    await withRequest(new Request(`http://panel.test${path}${url}`), () => withCache(() => draw(element)))

    return drawn
  }

  return { panel, open }
}

describe('in a panel', () => {
  test('the create page starts on them', async () => {
    const { panel, open } = shop()

    expect((await open(panel.Create, '/products/new', { resource: 'products' })).form!.values).toEqual({
      active: true,
      code: 'NEW',
      prices: [{ amount: 5 }],
    })
  })

  test("a block's reach the create page's fields", async () => {
    const { panel, open } = shop()
    const { form } = await open(panel.Create, '/pages/new', { resource: 'pages' })

    expect(form!.fields.find((field) => field.name === 'content')!.blocks![0]!.start).toEqual({ wide: true })
  })

  test('an edit shows the record, and only a row it adds starts on them', async () => {
    const { panel, open } = shop({ code: undefined })
    const { form } = await open(panel.Edit, '/products/1/edit', { resource: 'products', id: '1' })

    expect(form!.values).toMatchObject({ active: false, prices: [] })
    expect(form!.values.code).toBeUndefined()
    expect(form!.fields.find((field) => field.name === 'prices')!.blocks![0]!.start).toEqual({ amount: 5 })
  })

  test('a copy is the record, on a default only where it is not copied', async () => {
    const { panel, open } = shop()
    const { form } = await open(panel.Create, '/products/new?from=1', { resource: 'products' }, { from: '1' })

    expect(form!.values).toEqual({ name: 'Lamp', active: false, code: 'NEW', prices: [] })
  })

  test("a sheet's form and an action's input carry them", async () => {
    const { panel, open } = shop()
    const { buttons, table } = await open(panel.Index, '/products', { resource: 'products' }, { dir: 'asc', page: 1 })

    expect(buttons!.create!.quick!.start).toMatchObject({ active: true, prices: [{ amount: 5 }] })
    expect(table!.rowActions!.actions[0]!.start).toEqual({ notify: true })
  })
})

test('a blueprint starts on them, under the values it is given, and not when it edits', () => {
  const Signup = defineBlueprint({
    name: 'starts',
    form: z.object({ plan: z.enum(['free', 'pro']).default('free'), news: z.boolean().default(true) }),
    handle: () => {},
    update: () => {},
    theme: { BlueprintForm: () => null },
  })
  const values = (props: object) => (Signup.Form(props) as ReactElement<BlueprintFormProps>).props.values

  expect(values({})).toEqual({ plan: 'free', news: true })
  expect(values({ values: { plan: 'pro' } })).toEqual({ plan: 'pro', news: true })
  expect(values({ id: 1, values: { plan: 'pro' } })).toEqual({ plan: 'pro' })
})

test('a section of one field that is called the same says it once to the eye', async () => {
  const schema = z.object({ prices: z.array(z.object({ amount: z.number() })), tags: z.array(z.string()) })
  const stream = await renderToReadableStream(
    <ResourceForm
      action={async () => {}}
      fields={fieldsOf(schema)}
      values={{}}
      sections={[
        { title: 'Prices', fields: ['prices'] },
        { title: 'Words', fields: ['tags'] },
      ]}
      submit="Save"
      cancel="/"
    />,
  )

  await stream.allReady

  const html = await new Response(stream).text()
  const legends = [...html.matchAll(/<legend[^>]*class="([^"]*)"[^>]*>([^<]*)/g)].map(([, name, text]) => [
    text,
    name!.includes('sr-only'),
  ])

  expect(legends).toEqual([
    ['Prices', true],
    ['Tags', false],
  ])
})

test("a list's rows are named after its label, or as it says", async () => {
  const row = z.object({ amount: z.number() })
  const schema = z.object({ prices: z.array(row), items: z.array(row), addresses: z.array(row) })
  const stream = await renderToReadableStream(
    <ResourceForm
      action={async () => {}}
      fields={fieldsOf(schema, { items: { singular: 'Line item' } })}
      values={{ prices: [{ amount: 1 }], items: [] }}
      sections={[{ title: 'Money', fields: ['prices', 'items', 'addresses'], columns: 2 }]}
      submit="Save"
      cancel="/"
    />,
  )

  await stream.allReady

  const html = await new Response(stream).text()

  for (const said of ['Price 1', 'Add price', 'No items yet.', 'Add line item', 'Add address'])
    expect(html).toContain(said)
  // The row's own fields are laid out as its section is.
  expect(html.slice(html.indexOf('Price 1'))).toContain('sm:grid-cols-2')
})
