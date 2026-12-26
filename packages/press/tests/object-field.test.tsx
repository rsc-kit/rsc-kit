import { describe, expect, test } from 'bun:test'
import { renderToReadableStream } from 'react-dom/server'
import { z } from 'zod'
import { editable, valuesFor } from '../src/forms/blueprint.js'
import { fieldAt } from '../src/admin/relations.js'
import { browserChecks, copyOf, defineResource, fieldsOf, parse, relatedIn, tellable } from '../src/resource.js'
import { memorySource } from '../src/memory.js'
import { groupsOf } from '../src/shadcn/resource-form.js'
import { checkedNames } from '../src/shadcn/steps.js'
import { FieldList } from '../src/shadcn/fields.js'

const post = (values: Record<string, string>) => {
  const form = new FormData()

  for (const [name, value] of Object.entries(values)) form.append(name, value)

  return form
}

const address = z.object({
  line1: z.string().min(3, 'Too short'),
  city: z.string(),
  postcode: z.string().optional(),
  floors: z.number().optional(),
})
const of = (schema: z.ZodObject, fields?: Parameters<typeof fieldsOf>[1]) => ({
  schema,
  fields: fieldsOf(schema, fields),
})
const EMPTY = { 'address.line1': '', 'address.city': '', 'address.postcode': '', 'address.floors': '' }

describe('an object in the schema', () => {
  test('is its fields, named under it and labelled as a group', () => {
    const { fields } = of(z.object({ name: z.string(), address }), {
      address: { label: 'Where it is', fields: { line1: { label: 'Street' } } },
    })

    expect(fields.map(({ name, label, type, required }) => [name, label, type, required])).toEqual([
      ['name', 'Name', 'text', true],
      ['address.line1', 'Street', 'text', true],
      ['address.city', 'City', 'text', true],
      ['address.postcode', 'Postcode', 'text', false],
      ['address.floors', 'Floors', 'number', false],
    ])
    expect(fields[1]!.group).toEqual({ name: 'address', label: 'Where it is' })
  })

  test('is saved as one, its refusals under its fields', async () => {
    const target = of(z.object({ address }))

    expect(
      await parse(
        target,
        post({ ...EMPTY, 'address.line1': '1 Main', 'address.city': 'Kingston', 'address.floors': '2' }),
        {
          current: null,
        },
      ),
    ).toEqual({ ok: true, values: { address: { line1: '1 Main', city: 'Kingston', floors: 2 } } })
    expect(
      await parse(target, post({ ...EMPTY, 'address.line1': '1', 'address.city': 'Kingston' }), { current: null }),
    ).toEqual({ ok: false, errors: { 'address.line1': ['Too short'] } })
  })

  test('that may be absent is left out empty, or null, and asks for the rest once started', async () => {
    const optional = of(z.object({ address: address.optional() }))
    const nullable = of(z.object({ address: address.nullable() }))

    expect(optional.fields.every((field) => !field.required)).toBe(true)
    expect(await parse(optional, post(EMPTY), { current: null })).toEqual({ ok: true, values: {} })
    expect(await parse(nullable, post(EMPTY), { current: { address: { line1: 'Old', city: 'X' } } })).toEqual({
      ok: true,
      values: { address: null },
    })
    expect(await parse(optional, post({ ...EMPTY, 'address.city': 'Kingston' }), { current: null })).toMatchObject({
      ok: false,
      errors: { 'address.line1': ['Fill in this field.'] },
    })
  })

  test('not drawn at all is left out, so the save keeps what is stored', async () => {
    expect(await parse(of(z.object({ address: address.nullish() })), post({}), { current: { address: {} } })).toEqual({
      ok: true,
      values: {},
    })
  })

  test('shows, hides and is narrowed by its own fields first, then the form’s', async () => {
    const schema = z.object({
      kind: z.enum(['shop', 'web']),
      address: z.object({ country: z.string(), state: z.string().optional() }).optional(),
    })
    const target = of(schema, {
      address: {
        visible: { when: 'kind', is: 'shop' },
        fields: { state: { visible: { when: 'country', is: 'us' } } },
      },
    })

    expect(target.fields[2]!.visible).toEqual({
      all: [
        { when: 'kind', is: 'shop' },
        { when: 'address.country', is: 'us' },
      ],
    })

    const sent = { 'address.country': 'us', 'address.state': 'NY' }

    expect(await parse(target, post({ kind: 'shop', ...sent }), { current: null })).toMatchObject({
      values: { address: { country: 'us', state: 'NY' } },
    })
    expect(await parse(target, post({ kind: 'web', ...sent }), { current: null })).toEqual({
      ok: true,
      values: { kind: 'web' },
    })
  })

  test('is saved whole: a field disabled on an edit is saved as it was', async () => {
    const target = of(z.object({ address: z.object({ country: z.string(), city: z.string() }) }), {
      address: { fields: { country: { disabled: { editing: true } } } },
    })

    expect(
      await parse(target, post({ 'address.city': 'Negril' }), {
        current: { address: { country: 'jm', city: 'Kingston' } },
      }),
    ).toEqual({ ok: true, values: { address: { country: 'jm', city: 'Negril' } } })
  })

  test('keeps the file it had, and stores a new one under its name', async () => {
    const target = of(z.object({ brand: z.object({ logo: z.string().nullable(), tint: z.string() }) }), {
      brand: {
        fields: {
          logo: { type: 'image', storage: { put: async (_: File, at: { field: string }) => `/up/${at.field}` } },
        },
      },
    })
    const current = { brand: { logo: '/old.png', tint: 'red' } }
    const form = (logo: string | File) => {
      const sent = post({ 'brand.tint': 'blue' })

      sent.append('brand.logo', logo)

      return sent
    }
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'a.png', {
      type: 'image/png',
    })

    expect(await parse(target, form('/old.png'), { current })).toMatchObject({
      values: { brand: { logo: '/old.png', tint: 'blue' } },
    })
    expect(await parse(target, form('/not-mine.png'), { current })).toMatchObject({ values: { brand: { logo: null } } })
    expect(await parse(target, form(png), { current })).toMatchObject({ values: { brand: { logo: '/up/brand.logo' } } })
  })

  test('is read from a record: the form, a copy, its relations, a plugin', () => {
    const { fields } = of(z.object({ address: z.object({ city: z.string(), countryId: z.number() }).nullable() }), {
      address: { fields: { countryId: { relation: 'countries' } } },
    })
    const record = { id: 1, secret: 'no', address: { city: 'Negril', countryId: 3 } }
    const shown = { 'address.city': 'Negril', 'address.countryId': 3 }

    expect(valuesFor(fields, record)).toEqual(shown)
    expect(valuesFor(fields, { address: null })).toEqual({})
    expect(copyOf(fields, record)).toEqual(shown)
    expect(copyOf(fields, record, ['address'])).toEqual({})
    expect(relatedIn(fields, record)).toMatchObject([{ path: 'address.countryId', relation: 'countries', value: 3 }])
    expect(fieldAt(fields, 'address.countryId')!.relation).toBe('countries')
    expect(tellable(fields, { address: record.address })).toEqual({ address: record.address })
    expect(editable(fields, record)).toHaveLength(2)
  })

  test('is checked in the browser under its fields’ names', () => {
    const { schema, fields } = of(z.object({ address: address.nullable() }))
    const checks = browserChecks(schema, fields, false)!

    expect(Object.keys(checks.schema.properties)).toEqual([
      'address.line1',
      'address.city',
      'address.postcode',
      'address.floors',
    ])
  })

  test('that does not fit says why', () => {
    const refuses = (schema: z.ZodObject, said: RegExp, fields?: Parameters<typeof fieldsOf>[1]) =>
      expect(() => fieldsOf(schema, fields)).toThrow(said)

    refuses(z.object({ a: z.object({ b: z.object({ c: z.string() }) }) }), /objects do not nest/)
    refuses(z.object({ a: z.object({ b: z.array(z.object({ c: z.string() })) }) }), /the list field b/)
    refuses(z.object({ a: z.object({ key: z.string().meta({ writeOnly: true }) }) }), /lost on every edit/)
    refuses(z.object({ rows: z.array(z.object({ a: z.object({ b: z.string() }) })) }), /the object a in its rows/)
    refuses(z.object({ address }), /no field street/, { address: { fields: { street: {} } } })
  })

  test('with a control of its own, or of several shapes, is one field', () => {
    const { fields } = of(
      z.object({
        spot: z.object({ lat: z.number() }),
        either: z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]),
      }),
      { spot: { type: 'custom', component: () => null }, either: { type: 'custom', component: () => null } },
    )

    expect(fields.map((field) => field.name)).toEqual(['spot', 'either'])
  })

  test('without a JSON Schema is said in fields', async () => {
    const schema = { '~standard': { version: 1, vendor: 'own', validate: (value: unknown) => ({ value }) } } as never
    const fields = fieldsOf(schema, { address: { fields: { city: {}, zip: { required: false } } } })

    expect(fields.map((field) => field.name)).toEqual(['address.city', 'address.zip'])
    expect(await parse({ schema, fields }, post({ 'address.city': 'Negril' }), { current: null })).toMatchObject({
      values: { address: { city: 'Negril' } },
    })
  })
})

describe('its place in the form', () => {
  const { fields } = of(z.object({ name: z.string(), address }), { address: { description: 'Printed on labels.' } })

  test('a section and a duplicate name it whole, or a field of it', () => {
    const names = groupsOf(
      [
        { title: 'Where', fields: ['address'] },
        { title: 'City', fields: ['address.city'] },
      ],
      fields,
    ).map((group) => group.fields.map((field) => field.name))

    expect(names).toEqual([['address.line1', 'address.postcode', 'address.floors'], ['address.city'], ['name']])

    const define = (section: string) => () =>
      defineResource<{ id: number; name: string }>()({
        name: 'shops',
        key: 'id',
        title: 'name',
        source: memorySource([] as { id: number; name: string }[], 'id', (id) => ({ id, name: '' })),
        table: (col) => [col.text('name')],
        form: z.object({ name: z.string(), address }),
        sections: [{ title: 'Where', fields: [section] }],
        duplicate: { except: ['address'] },
        precognitive: ['address'],
      })

    expect(define('address')).not.toThrow()
    expect(define('address.city')).not.toThrow()
    expect(define('adress')).toThrow(/names adress/)
    expect(checkedNames(fields)).toEqual([
      'name',
      'address.line1',
      'address',
      'address.city',
      'address.postcode',
      'address.floors',
    ])
  })

  test('is drawn under one heading, with what is wrong with all of it', async () => {
    const stream = await renderToReadableStream(
      <FieldList
        fields={fields}
        values={{ 'address.city': 'Negril' }}
        error={(name) => (name === 'address' ? 'Not one we deliver to' : undefined)}
      />,
    )

    await stream.allReady

    const html = await new Response(stream).text()

    expect(html.match(/<legend/g)).toHaveLength(1)
    expect(html).toContain('Printed on labels.')
    expect(html).toContain('name="address.city"')
    expect(html).toContain('value="Negril"')
    expect(html).toContain('Not one we deliver to')
  })
})
