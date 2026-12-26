import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { isActionValidationError } from '@rsc-kit/core/action'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { FormProps } from '../src/admin/theme'
import type { FormProps as BlueprintFormProps } from '../src/forms/theme'
import { memorySource } from '../src/memory'
import { defineResource } from '../src/resource'
import { theme } from './theme'
import * as z from 'zod'
import { draw } from './draw'
import { ALWAYS, holds, NEVER, resolved, settle, slugify } from '../src/conditions'
import { saveRecord, submitForm } from './acting'
import { defineBlueprint } from '../src/forms/blueprint'
import { fieldsOf, parse, settled, uploadsItself, valuesFrom } from '../src/resource'
import type { FormSchema } from '../src/resource'

/**
 * A field shown only while another says so, and a slug made from another
 * field: plain data the browser applies while the visitor types, and the
 * server applies again to what was sent.
 */
const submit = (values: Record<string, string>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(values)) data.set(name, value)

  return data
}

/** A schema described as JSON Schema alone, refusing nothing. */
const described = (input: Record<string, unknown>) =>
  ({
    '~standard': {
      version: 1,
      vendor: 'rsc-kit',
      validate: (value: unknown) => ({ value }),
      jsonSchema: { input: () => input },
    },
  }) as unknown as FormSchema

describe('a condition', () => {
  const read = (values: Record<string, string | boolean>) => (name: string) => values[name] ?? ''

  test('is one value, several, or the opposite of them', () => {
    expect(holds({ when: 'type', is: 'business' }, read({ type: 'business' }))).toBe(true)
    expect(holds({ when: 'type', is: 'business' }, read({ type: 'person' }))).toBe(false)
    expect(holds({ when: 'type', is: ['business', 'charity'] }, read({ type: 'charity' }))).toBe(true)
    expect(holds({ when: 'type', not: 'person' }, read({ type: 'business' }))).toBe(true)
    expect(holds({ when: 'count', is: 2 }, read({ count: '2' }))).toBe(true)
  })

  test('with no value, is whether the field is filled in or switched on', () => {
    expect(holds({ when: 'shipping' }, read({ shipping: true }))).toBe(true)
    expect(holds({ when: 'shipping' }, read({ shipping: false }))).toBe(false)
    expect(holds({ when: 'shipping', is: false }, read({ shipping: false }))).toBe(true)
    expect(holds({ when: 'coupon' }, read({}))).toBe(false)
  })
})

test('a slug is lowercase letters, digits and dashes', () => {
  expect(slugify('Café & Bar - Downtown!')).toBe('cafe-bar-downtown')
  expect(slugify('  Hello   World  ')).toBe('hello-world')
})

describe('fields', () => {
  const account = z.object({
    type: z.enum(['person', 'business']),
    company: z.string().optional(),
    name: z.string(),
    slug: z.string(),
  })

  test('take visible and from from the app', () => {
    const fields = fieldsOf(account, {
      company: { visible: { when: 'type', is: 'business' } },
      slug: { from: { field: 'name' } },
    })

    expect(fields.find((field) => field.name === 'company')).toMatchObject({
      visible: { when: 'type', is: 'business' },
      required: false,
    })
    expect(fields.find((field) => field.name === 'slug')).toMatchObject({ from: { field: 'name' } })
  })

  test('take an x-visible rule as shown when, and required then', () => {
    const fields = fieldsOf(
      described({
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['person', 'business'] },
          company: { type: 'string', 'x-visible': { when: 'type', is: ['business'], required: true } },
        },
        required: ['type'],
      }),
    )

    expect(fields[1]).toMatchObject({ name: 'company', required: true, visible: { when: 'type', is: ['business'] } })
  })

  test('that name a field the form does not have fail at startup', () => {
    expect(() => fieldsOf(account, { company: { visible: { when: 'kind', is: 'business' } } })).toThrow(
      'shown when kind',
    )
    expect(() => fieldsOf(account, { slug: { from: { field: 'title' } } })).toThrow('made from title')
  })
})

describe('what the server keeps', () => {
  const fields = fieldsOf(
    z.object({
      type: z.enum(['person', 'business']),
      company: z.string().optional(),
      vat: z.boolean(),
      name: z.string(),
      slug: z.string(),
    }),
    {
      company: { visible: { when: 'type', is: 'business' } },
      vat: { visible: { when: 'type', is: 'business' } },
      slug: { from: { field: 'name' } },
    },
  )

  test('drops what a hidden field was sent anyway', () => {
    expect(
      valuesFrom({ fields }, submit({ type: 'person', company: 'Acme', vat: 'on', name: 'Ada', slug: 'ada' })),
    ).toEqual({ type: 'person', name: 'Ada', slug: 'ada' })
    expect(valuesFrom({ fields }, submit({ type: 'business', company: 'Acme', name: 'Ada', slug: 'ada' }))).toEqual({
      type: 'business',
      company: 'Acme',
      vat: false,
      name: 'Ada',
      slug: 'ada',
    })
  })

  test('makes a slug left empty, and keeps one typed by hand', () => {
    expect(valuesFrom({ fields }, submit({ type: 'person', name: 'Ada Lovelace', slug: '' })).slug).toBe('ada-lovelace')
    expect(valuesFrom({ fields }, submit({ type: 'person', name: 'Ada Lovelace', slug: 'countess' })).slug).toBe(
      'countess',
    )
  })

  test("in a blueprint's form, end to end", async () => {
    const saved: unknown[] = []

    defineBlueprint({
      name: 'c1',
      form: z.object({
        type: z.enum(['person', 'business']),
        company: z.string().min(2).optional(),
        title: z.string(),
        slug: z.string().min(1),
      }),
      fields: { company: { visible: { when: 'type', is: 'business' } }, slug: { from: { field: 'title' } } },
      theme: { BlueprintForm: () => null },
      handle: (values) => void saved.push(values),
    })

    await submitForm('c1', null, submit({ type: 'person', company: 'x', title: 'Hello World', slug: '' }))

    // The company a person was never shown is not refused for being short; it is not there.
    expect(saved).toEqual([{ type: 'person', title: 'Hello World', slug: 'hello-world' }])
  })
})

describe('a condition of several', () => {
  const read = (values: Record<string, string | boolean>) => (name: string) => values[name] ?? ''
  // Products: a package size for package pricing, or usage-based pricing by the package.
  const packaged = {
    any: [
      { when: 'pricing_model', is: 'package' },
      {
        all: [
          { when: 'pricing_model', is: 'usage_based' },
          { when: 'usage_mode', is: 'per_package' },
        ],
      },
    ],
  }

  test('holds when every one of all holds, or one of any', () => {
    expect(holds(packaged, read({ pricing_model: 'package' }))).toBe(true)
    expect(holds(packaged, read({ pricing_model: 'usage_based', usage_mode: 'per_package' }))).toBe(true)
    expect(holds(packaged, read({ pricing_model: 'usage_based', usage_mode: 'per_unit' }))).toBe(false)
    expect(holds(packaged, read({ pricing_model: 'flat' }))).toBe(false)
  })

  test('of none: all holds, any does not', () => {
    expect(holds(ALWAYS, read({}))).toBe(true)
    expect(holds(NEVER, read({}))).toBe(false)
  })
})

describe('a fact, or editing', () => {
  const read = () => ''
  const test_ = { editing: false, facts: { mode: 'test' } }
  const live = { editing: true, facts: { mode: 'live' } }

  test('holds by what the form was told', () => {
    expect(holds({ fact: 'mode', is: 'test' }, read, test_)).toBe(true)
    expect(holds({ fact: 'mode', is: 'test' }, read, live)).toBe(false)
    expect(holds({ fact: 'plan' }, read, test_)).toBe(false)
    expect(holds({ editing: true }, read, live)).toBe(true)
    expect(holds({ editing: true }, read, test_)).toBe(false)
  })

  test('is settled before the browser sees it, and what is left reads only fields', () => {
    expect(settle({ fact: 'mode', is: 'test' }, test_)).toEqual(ALWAYS)
    expect(settle({ editing: true }, test_)).toEqual(NEVER)
    // Create payment: a receipt email while a receipt is sent, never in test mode.
    const receipt = { all: [{ when: 'send_receipt' }, { fact: 'mode', not: 'test' }] }

    expect(settle(receipt, live)).toEqual({ when: 'send_receipt' })
    expect(settle(receipt, test_)).toEqual(NEVER)
    expect(settle({ any: [{ when: 'a' }, { editing: true }] }, live)).toEqual(ALWAYS)
    expect(settle({ any: [{ when: 'a' }, { editing: true }] }, test_)).toEqual({ when: 'a' })
  })

  test('left unsettled, is a mistake and not a false', () => {
    expect(() => holds({ fact: 'mode', is: 'test' }, read)).toThrow('reached the browser unsettled')
  })
})

describe('disabled and required', () => {
  const meter = z.object({
    aggregation: z.enum(['count', 'sum']),
    window: z.enum(['raw', 'hour']),
    due: z.string().optional(),
    method: z.enum(['charge', 'send']),
  })

  test('take a condition from the app, required as requiredWhen', () => {
    const fields = fieldsOf(meter, {
      aggregation: { disabled: { when: 'window', not: 'raw' } },
      due: { required: { when: 'method', is: 'send' } },
    })

    expect(fields.find((field) => field.name === 'aggregation')).toMatchObject({
      disabled: { when: 'window', not: 'raw' },
    })
    expect(fields.find((field) => field.name === 'due')).toMatchObject({
      required: false,
      requiredWhen: { when: 'method', is: 'send' },
    })
    expect(fieldsOf(meter, { due: { required: true } }).find((field) => field.name === 'due')!.required).toBe(true)
  })

  test('that name a field the form does not have fail at startup, however deep', () => {
    expect(() => fieldsOf(meter, { aggregation: { disabled: { when: 'windw' } } })).toThrow('disabled when windw')
    expect(() =>
      fieldsOf(meter, { due: { required: { all: [{ when: 'method' }, { any: [{ when: 'mehtod' }] }] } } }),
    ).toThrow('required when mehtod')
    expect(() => fieldsOf(meter, { due: { visible: { when: 'due' } } })).toThrow('shown when due')
  })

  test('a disabled field is dropped from a post, as the browser does not send it', () => {
    const fields = fieldsOf(meter, { aggregation: { disabled: { when: 'window', not: 'raw' } } })

    expect(valuesFrom({ fields }, submit({ aggregation: 'sum', window: 'hour', method: 'charge' }))).toEqual({
      window: 'hour',
      method: 'charge',
    })
    expect(valuesFrom({ fields }, submit({ aggregation: 'sum', window: 'raw', method: 'charge' }))).toEqual({
      aggregation: 'sum',
      window: 'raw',
      method: 'charge',
    })
  })
})

describe('a field that is off', () => {
  const read = (values: Record<string, string | boolean>) => (name: string) => values[name] ?? ''

  test('reads as empty to the others, however far it reaches', () => {
    const fields = [
      { name: 'status' },
      { name: 'featured', type: 'toggle', disabled: { when: 'status', is: 'archived' } },
      { name: 'banner', visible: { when: 'featured' } },
      { name: 'caption', visible: { when: 'banner' } },
    ]
    const archived = resolved(fields, read({ status: 'archived', featured: true, banner: 'sale.png', caption: 'Sale' }))

    expect([...archived.off].sort()).toEqual(['banner', 'caption', 'featured'])
    expect(archived.read('featured')).toBe(false)
    expect([...resolved(fields, read({ status: 'active', featured: true, banner: 'sale.png' })).off]).toEqual([])
  })

  test('but disabled on an edit reads as what the record has, unless it is hidden as well', () => {
    const kind = { name: 'kind', disabled: ALWAYS, keeps: true }
    const fields = [kind, { name: 'trial', visible: { when: 'kind', is: 'plan' } }]
    const record = (name: string) => ({ kind: 'plan' })[name]

    expect([...resolved(fields, read({}), record).off]).toEqual(['kind'])
    expect([...resolved(fields, read({ kind: 'plan' })).off]).toEqual(['kind', 'trial'])
    expect([...resolved([{ ...kind, visible: NEVER }, fields[1]!], read({}), record).off]).toEqual(['kind', 'trial'])

    const featured = { name: 'featured', type: 'toggle', disabled: ALWAYS, keeps: true }

    expect(resolved([featured], read({}), () => true).read('featured')).toBe(true)
    expect(resolved([featured], read({}), () => null).read('featured')).toBe(false)
  })

  test('that reads itself stops rather than going round for ever', () => {
    expect(() =>
      resolved([{ name: 'odd', type: 'toggle', disabled: { not: true, when: 'odd' } }], read({ odd: true })),
    ).not.toThrow()
  })

  test('drives no other field on the server, even sent by hand', async () => {
    const product = z.object({
      status: z.string(),
      featured: z.boolean().optional(),
      description: z.string().optional(),
    })
    const target = {
      schema: product,
      fields: fieldsOf(product, {
        featured: { disabled: { when: 'status', is: 'archived' } },
        description: { required: { when: 'featured' } },
      }),
    }

    expect(
      await parse(target, submit({ status: 'archived', featured: 'on', description: '' }), { current: null }),
    ).toEqual({ ok: true, values: { status: 'archived' } })
    expect(
      await parse(target, submit({ status: 'active', featured: 'on', description: '' }), { current: null }),
    ).toEqual({ ok: false, errors: { description: ['Fill in this field.'] } })
  })
})

describe('what a save is refused, and keeps', () => {
  const invoice = z.object({
    method: z.enum(['charge', 'send']),
    due: z.string().optional(),
    memo: z.string().optional(),
    note: z.string().optional(),
  })
  const fields = fieldsOf(invoice, {
    due: { required: { when: 'method', is: 'send' } },
    memo: { visible: { when: 'method', is: 'send' }, required: { when: 'method', is: 'send' } },
    note: { disabled: { editing: true } },
  })
  const target = { schema: invoice, fields }

  test('a field required by its condition and left empty', async () => {
    expect(await parse(target, submit({ method: 'send', due: '', memo: ' ' }), { current: null })).toEqual({
      ok: false,
      errors: { due: ['Fill in this field.'], memo: ['Fill in this field.'] },
    })
    expect(await parse(target, submit({ method: 'charge', due: '' }), { current: null })).toEqual({
      ok: true,
      values: { method: 'charge' },
    })
    expect(
      await parse(target, submit({ method: 'send', due: '2027-01-01', memo: 'Net 30' }), { current: null }),
    ).toMatchObject({ ok: true })
  })

  test('but not while it is hidden', async () => {
    const later = {
      schema: invoice,
      fields: fieldsOf(invoice, { memo: { visible: { when: 'due' }, required: { when: 'method', is: 'send' } } }),
    }

    expect(await parse(later, submit({ method: 'send', memo: '' }), { current: null })).toEqual({
      ok: true,
      values: { method: 'send' },
    })
    expect(await parse(later, submit({ method: 'send', due: 'soon', memo: '' }), { current: null })).toEqual({
      ok: false,
      errors: { memo: ['Fill in this field.'] },
    })
  })

  test("in the panel's words", async () => {
    expect(
      await parse(target, submit({ method: 'send', memo: 'x' }), {
        current: null,
        messages: { ...(await import('../src/admin/messages')).english, fillIn: 'Requis.' },
      }),
    ).toEqual({
      ok: false,
      errors: { due: ['Requis.'] },
    })
  })

  test('a field disabled on an edit keeps what the record has, and is not written back', async () => {
    const current = { method: 'charge', note: 'from the start' }

    expect(await parse(target, submit({ method: 'charge', note: 'changed' }), { current })).toEqual({
      ok: true,
      values: { method: 'charge' },
    })
    expect(await parse(target, submit({ method: 'charge', note: 'first' }), { current: null })).toEqual({
      ok: true,
      values: { method: 'charge', note: 'first' },
    })
  })

  test("a field disabled on an edit still decides the others', by the record and not by the post", async () => {
    const link = z.object({ kind: z.enum(['once', 'plan']), trial: z.string().optional() })
    const target = {
      schema: link,
      fields: fieldsOf(link, {
        kind: { disabled: { editing: true } },
        trial: { visible: { when: 'kind', is: 'plan' }, required: { when: 'kind', is: 'plan' } },
      }),
    }

    expect(await parse(target, submit({ trial: '14' }), { current: { kind: 'plan' } })).toMatchObject({
      ok: true,
      values: { trial: '14' },
    })
    expect(await parse(target, submit({ trial: '' }), { current: { kind: 'plan' } })).toEqual({
      ok: false,
      errors: { trial: ['Fill in this field.'] },
    })

    const once: unknown = await parse(target, submit({ kind: 'plan', trial: '14' }), { current: { kind: 'once' } })

    expect(once).toEqual({ ok: true, values: {} })
  })

  test('a fact the save is told decides as the drawing did', async () => {
    const receipt = z.object({ send_receipt: z.boolean().optional(), email: z.string().optional() })
    const conditioned = {
      schema: receipt,
      fields: fieldsOf(receipt, {
        send_receipt: { disabled: { fact: 'mode', is: 'test' } },
        email: { required: { all: [{ when: 'send_receipt' }, { fact: 'mode', not: 'test' }] } },
      }),
    }

    expect(
      await parse(conditioned, submit({ send_receipt: 'on' }), { current: null, facts: { mode: 'live' } }),
    ).toEqual({ ok: false, errors: { email: ['Fill in this field.'] } })
    expect(
      await parse(conditioned, submit({ send_receipt: 'on' }), { current: null, facts: { mode: 'test' } }),
    ).toEqual({ ok: true, values: {} })
  })

  test("settling keeps a field's storage, so it still uploads", () => {
    const storage = { put: async () => 'https://cdn.test/a.png' }
    const fields = fieldsOf(z.object({ logo: z.string().optional() }), {
      logo: { type: 'image', storage, disabled: { fact: 'locked' } },
    })
    const copy = settled(fields, { editing: false, facts: { locked: false } })

    expect(copy[0]).not.toBe(fields[0])
    expect(copy[0]!.disabled).toEqual(NEVER)
    expect(uploadsItself(copy)).toBe(uploadsItself(fields))
  })
})

describe('facts, end to end', () => {
  const refusal = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (error: unknown) => (isActionValidationError(error) ? error.errors : null),
    )
  const payment = z.object({ amount: z.number(), send_receipt: z.boolean().optional(), email: z.string().optional() })
  const fields = {
    send_receipt: { disabled: { fact: 'mode', is: 'test' } },
    email: {
      visible: { all: [{ when: 'send_receipt' }, { fact: 'mode', not: 'test' }] },
      required: { when: 'send_receipt' },
    },
  } as const

  test("a panel's are asked as the visitor where its form is drawn and where it is saved", async () => {
    type Row = { id: number; amount: number }
    let mode = 'test'
    const asked: unknown[] = []
    const saved: unknown[] = []
    const payments = defineResource<Row>()({
      name: 'payments',
      key: 'id',
      title: 'amount',
      source: {
        ...memorySource<Row, z.infer<typeof payment>>([], 'id', (id, values) => ({ id, amount: values.amount })),
        create: async (values) => (saved.push(values), { id: 1, amount: 0 }),
      },
      table: (col) => [col.text('amount')],
      form: payment,
      fields,
    })
    const drawn: FormProps[] = []
    const panel = definePanel({
      theme: { ...theme, Form: (props) => (drawn.push(props), null) },
      path: '/c-facts',
      resources: [payments],
      facts: (context) => (asked.push(context), { mode }),
    })
    await withRequest(new Request('http://panel.test/c-facts/payments/new'), () =>
      withCache(() =>
        draw(
          panel.Create({
            params: Promise.resolve({ resource: 'payments' }),
            searchParams: Promise.resolve(undefined as never),
          }),
        ),
      ),
    )

    // In test mode the receipt is off, and the email never shows: decided before the browser sees them.
    expect(drawn[0]!.fields.find((field) => field.name === 'send_receipt')!.disabled).toEqual(ALWAYS)
    expect(drawn[0]!.fields.find((field) => field.name === 'email')!.visible).toEqual(NEVER)
    expect(asked).toEqual([{ tenant: null, timeZone: 'UTC' }])

    const sent = () => submit({ amount: '5', send_receipt: 'on', email: 'a@b.test' })

    await saveRecord('/c-facts', 'payments', null, sent()).catch(() => {})
    expect(saved).toEqual([{ amount: 5 }])

    mode = 'live'
    expect(
      await refusal(saveRecord('/c-facts', 'payments', null, submit({ amount: '5', send_receipt: 'on' }))),
    ).toEqual({ email: ['Fill in this field.'] })
    await saveRecord('/c-facts', 'payments', null, sent()).catch(() => {})
    expect(saved.at(-1)).toEqual({ amount: 5, send_receipt: true, email: 'a@b.test' })
  })

  test("a blueprint's are asked where a page draws it and where it is sent", async () => {
    let mode = 'test'
    const saved: unknown[] = []
    const drawn: BlueprintFormProps[] = []
    const checkout = defineBlueprint({
      name: 'c-facts-bp',
      theme: { BlueprintForm: (props) => (drawn.push(props), null) },
      honeypot: false,
      form: payment,
      fields,
      facts: async () => ({ mode }),
      handle: (values) => void saved.push(values),
    })
    const outer = checkout.Form({}) as ReactElement
    const inner = (await (outer.type as () => Promise<ReactElement>)()) as ReactElement

    ;(inner.type as (props: unknown) => unknown)(inner.props)

    expect(drawn[0]!.fields.find((field) => field.name === 'email')!.visible).toEqual(NEVER)

    await submitForm('c-facts-bp', null, submit({ amount: '5', send_receipt: 'on', email: 'a@b.test' }))
    mode = 'live'
    await submitForm('c-facts-bp', null, submit({ amount: '6', send_receipt: 'on', email: 'a@b.test' }))

    expect(saved).toEqual([{ amount: 5 }, { amount: 6, send_receipt: true, email: 'a@b.test' }])
  })

  test('without facts, a blueprint is drawn at once', () => {
    const drawn: BlueprintFormProps[] = []
    const plain = defineBlueprint({
      name: 'c-plain',
      theme: { BlueprintForm: (props) => (drawn.push(props), null) },
      form: z.object({ a: z.string() }),
      handle: () => {},
    })
    const element = plain.Form({}) as ReactElement

    ;(element.type as (props: unknown) => unknown)(element.props)

    expect(drawn).toHaveLength(1)
  })
})
