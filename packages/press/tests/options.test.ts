import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import * as z from 'zod'
import { isActionValidationError } from '@rsc-kit/core/action'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { relationChoices, saveRecord } from './acting'
import { definePanel } from '../src/admin/panel'
import { memorySource } from '../src/memory'
import { defineResource, fieldsOf, parse } from '../src/resource'
import type { Field } from '../src/resource'
import { inBlock } from '../src/conditions'
import { theme } from './theme'

const form = (entries: [string, string][]) => {
  const data = new FormData()

  for (const [key, value] of entries) data.append(key, value)

  return data
}

/** A save ends in redirect(), which throws its signal: run it and keep going. */
const settle = (promise: Promise<unknown>) => promise.then(() => undefined, () => undefined)

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (isActionValidationError(error) ? error.errors : null),
  )

describe('an option offered under a condition', () => {
  const schema = z.object({ country: z.enum(['de', 'us']), method: z.enum(['card', 'sepa', 'ach']) })
  const fields = () =>
    fieldsOf(schema, {
      method: {
        options: [
          'card',
          { value: 'sepa', label: 'SEPA', visible: { when: 'country', is: 'de' } },
          { value: 'ach', label: 'ACH', visible: { when: 'country', is: 'us' } },
        ],
      },
    })

  test('is refused when picked while it is not offered', async () => {
    const sent = (country: string, method: string) => parse({ schema, fields: fields() }, form([['country', country], ['method', method]]))

    expect(await sent('de', 'sepa')).toEqual({ ok: true, values: { country: 'de', method: 'sepa' } } as never)
    expect(await sent('us', 'sepa')).toEqual({ ok: false, errors: { method: ['Choose one of the options offered.'] } } as never)
    expect(await sent('us', 'card')).toMatchObject({ ok: true })
  })

  test('must read a field of the form', () => {
    expect(() => fieldsOf(schema, { method: { options: [{ value: 'sepa', label: 'SEPA', visible: { when: 'region', is: 'eu' } }] } })).toThrow(
      'the option sepa of method is offered when region, and the form has no other field of that name',
    )
  })
})

type Row = { id: number; name: string; country_id?: string }

describe('a relation narrowed by another field', () => {
  // Loaded whole, so the browser narrows; one that pages on the server is asked.
  const cities = (paged = false) =>
    defineResource<Row>()({
      name: 'cities',
      ...(paged ? { filters: [{ key: 'country_id' as const, type: 'select' as const }] } : { mode: 'client' as const }),
      key: 'id',
      title: 'name',
      source: memorySource<Row, { name: string }>(
        [
          { id: 1, name: 'Berlin', country_id: 'de' },
          { id: 2, name: 'Boston', country_id: 'us' },
        ],
        'id',
        (id, values) => ({ id, ...values }),
      ),
      table: (col) => [col.text('name')],
      form: z.object({ name: z.string(), country_id: z.enum(['de', 'us']) }),
    })
  const schema = z.object({ name: z.string(), country: z.enum(['de', 'us']), cityId: z.number().int() })
  const offices = () =>
    defineResource<Row>()({
      name: 'offices',
      key: 'id',
      title: 'name',
      source: memorySource<Row, z.infer<typeof schema>>([], 'id', (id, values) => ({ id, name: values.name })),
      table: (col) => [col.text('name')],
      form: schema,
      fields: { cityId: { relation: 'cities', where: { country_id: 'country' } } },
    })
  const sent = (country: string, city: string) => form([['name', 'HQ'], ['country', country], ['cityId', city]])

  test('offers each row while the form says what the row says', async () => {
    const drawn: Field[][] = []
    const panel = definePanel({ theme: { ...theme, Form: (props) => (drawn.push(props.fields), null) }, path: '/o-draw', resources: [cities(), offices()] })
    const create = panel.Create({ params: Promise.resolve({ resource: 'offices' }), searchParams: Promise.resolve(undefined as never) }) as ReactElement<{ children: ReactElement }>
    const body = create.props.children
    const page = await withRequest(new Request('http://panel.test/o-draw/offices/new'), () => withCache(() => (body.type as (props: unknown) => Promise<ReactElement>)(body.props)))

    ;(page.type as (props: unknown) => unknown)(page.props)

    expect(drawn[0]!.find((field) => field.name === 'cityId')!.options).toEqual([
      { value: '1', label: 'Berlin', visible: { when: 'country', is: 'de' } },
      { value: '2', label: 'Boston', visible: { when: 'country', is: 'us' } },
    ])
  })

  test('takes only a row of what the form says', async () => {
    const resource = offices()

    definePanel({ theme, path: '/o-save', resources: [cities(), resource] })

    expect(await refusal(saveRecord('/o-save', 'offices', null, sent('us', '1')))).toEqual({ cityId: ['Choose one of the listed cities.'] })
    await settle(saveRecord('/o-save', 'offices', null, sent('de', '1')))
    expect((await resource.source.list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, { tenant: null })).rows).toHaveLength(1)
  })

  test('of a resource that pages on the server, asks for its rows as the form changes', async () => {
    const drawn: Field[][] = []
    const panel = definePanel({ theme: { ...theme, Form: (props) => (drawn.push(props.fields), null) }, path: '/o-fetch', resources: [cities(true), offices()] })
    const create = panel.Create({ params: Promise.resolve({ resource: 'offices' }), searchParams: Promise.resolve(undefined as never) }) as ReactElement<{ children: ReactElement }>
    const body = create.props.children
    const page = await withRequest(new Request('http://panel.test/o-fetch/offices/new'), () => withCache(() => (body.type as (props: unknown) => Promise<ReactElement>)(body.props)))

    ;(page.type as (props: unknown) => unknown)(page.props)

    const city = drawn[0]!.find((field) => field.name === 'cityId')!

    // No country yet: no rows sent, and a way to ask for them.
    expect(city.options).toEqual([])
    expect(typeof city.fetchChoices).toBe('function')
    expect(await relationChoices('/o-fetch', 'offices', 'cityId', 'create', ['us'])).toEqual([{ value: '2', label: 'Boston' }])
    expect(await relationChoices('/o-fetch', 'offices', 'cityId', 'create', [''])).toEqual([])
    await expect(relationChoices('/o-fetch', 'offices', 'name', 'create', ['us'])).rejects.toThrow('has no field name narrowed from the server')
  })

  test('of a resource that pages on the server needs its column as a filter', async () => {
    const unfiltered = defineResource<Row>()({ name: 'cities', key: 'id', title: 'name', source: memorySource<Row, { name: string }>([], 'id', (id, values) => ({ id, ...values })), table: (col) => [col.text('name')], form: z.object({ name: z.string() }) })

    definePanel({ theme, path: '/o-nofilter', resources: [unfiltered, offices()] })

    await expect(relationChoices('/o-nofilter', 'offices', 'cityId', 'create', ['us'])).rejects.toThrow("offices's cityId is narrowed by country_id, so cities needs it as a filter")
  })

  test('must be narrowed by a field of the form', () => {
    expect(() => fieldsOf(schema, { cityId: { relation: 'cities', where: { country_id: 'nation' } } })).toThrow(
      'the field cityId is narrowed by nation, and the form has no other field of that name',
    )
  })
})

describe('a relation that fills other fields', () => {
  type Price = { id: number; name: string; amount: number }
  const prices = () =>
    defineResource<Price>()({
      name: 'prices',
      key: 'id',
      title: 'name',
      mode: 'client',
      source: memorySource<Price, { name: string; amount: number }>([{ id: 1, name: 'Seat', amount: 1250 }], 'id', (id, values) => ({ id, ...values })),
      table: (col) => [col.text('name')],
      form: z.object({ name: z.string(), amount: z.number() }),
    })
  const item = z.object({ priceId: z.number().int(), description: z.string(), unitAmount: z.number(), paid: z.boolean() })
  const schema = z.object({ title: z.string(), priceId: z.number().int(), description: z.string(), unitAmount: z.number(), items: z.array(item) })
  const invoices = () =>
    defineResource<{ id: number; title: string }>()({
      name: 'invoices',
      key: 'id',
      title: 'title',
      source: memorySource<{ id: number; title: string }, z.infer<typeof schema>>([], 'id', (id, values) => ({ id, title: values.title })),
      table: (col) => [col.text('title')],
      form: schema,
      fields: {
        priceId: { relation: 'prices', fills: { description: 'name' } },
        items: { fields: { priceId: { relation: 'prices', fills: (price) => ({ description: price.name, unitAmount: (Number(price.amount) / 100).toFixed(2) }) } } },
      },
    })
  const draw = async (path: string) => {
    const drawn: Field[][] = []
    const panel = definePanel({ theme: { ...theme, Form: (props) => (drawn.push(props.fields), null) }, path, resources: [prices(), invoices()] })
    const create = panel.Create({ params: Promise.resolve({ resource: 'invoices' }), searchParams: Promise.resolve(undefined as never) }) as ReactElement<{ children: ReactElement }>
    const body = create.props.children
    const page = await withRequest(new Request(`http://panel.test${path}/invoices/new`), () => withCache(() => (body.type as (props: unknown) => Promise<ReactElement>)(body.props)))

    ;(page.type as (props: unknown) => unknown)(page.props)

    return drawn[0]!
  }

  test('carries each row\'s values on its option, worked out on the server', async () => {
    const fields = await draw('/f-draw')
    const price = fields.find((field) => field.name === 'priceId')!
    const row = fields.find((field) => field.name === 'items')!.blocks![0]!.fields.find((field) => field.name === 'priceId')!

    expect(price.options).toEqual([{ value: '1', label: 'Seat', fills: { description: 'Seat' } }])
    expect(row.options).toEqual([{ value: '1', label: 'Seat', fills: { description: 'Seat', unitAmount: '12.50' } }])
    // The mapping and the function stay on the server.
    expect('fills' in price || 'fills' in row).toBe(false)
  })

  test('in a row, fills that row\'s fields', () => {
    const field = { name: 'priceId', label: 'Price', type: 'select' as const, required: true, options: [{ value: '1', label: 'Seat', fills: { description: 'Seat' } as Record<string, string> }] }

    expect(inBlock(field, 'items.2.').options).toEqual([{ value: '1', label: 'Seat', fills: { 'items.2.description': 'Seat' } }])
  })

  test('fills only typed fields the form has', () => {
    expect(() => fieldsOf(schema, { priceId: { relation: 'prices', fills: { memo: 'name' } } })).toThrow('the field priceId fills memo, and the form has no other field of that name')
    expect(() => fieldsOf(item, { priceId: { relation: 'prices', fills: { paid: 'name' } } })).toThrow('the field priceId fills paid, a toggle field: a pick fills text, textarea, number and email fields')
    expect(() => fieldsOf(schema, { title: { fills: { description: 'name' } } })).toThrow('the field title has fills without a relation to fill from')
  })

  test('a function naming a field the form does not have fails the draw', async () => {
    const wrong = () =>
      defineResource<{ id: number; title: string }>()({
        name: 'invoices',
        key: 'id',
        title: 'title',
        source: memorySource<{ id: number; title: string }, z.infer<typeof schema>>([], 'id', (id, values) => ({ id, title: values.title })),
        table: (col) => [col.text('title')],
        form: schema,
        fields: { priceId: { relation: 'prices', fills: () => ({ memo: 'x' }) } },
      })
    const panel = definePanel({ theme, path: '/f-wrong', resources: [prices(), wrong()] })
    const create = panel.Create({ params: Promise.resolve({ resource: 'invoices' }), searchParams: Promise.resolve(undefined as never) }) as ReactElement<{ children: ReactElement }>
    const body = create.props.children

    await expect(withRequest(new Request('http://panel.test/f-wrong/invoices/new'), () => withCache(() => (body.type as (props: unknown) => Promise<ReactElement>)(body.props)))).rejects.toThrow(
      'the field priceId fills memo, and the form has no other field of that name',
    )
  })
})
