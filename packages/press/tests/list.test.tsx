// A list field: rows of the same fields, from z.array(z.object({...})). Each
// row is posted as items.0.qty, items.1.qty, ... and its conditions read its
// own row.

import { describe, expect, test } from 'bun:test'
import { renderToReadableStream } from 'react-dom/server'
import * as z from 'zod'
import { defineBlock } from '../src/blocks'
import { fieldsOf, parse } from '../src/resource'
import { ResourceForm } from '../src/shadcn/resource-form'

const form = (entries: [string, string][]) => {
  const data = new FormData()

  for (const [key, value] of entries) data.append(key, value)

  return data
}

const invoice = z.object({
  customer: z.string(),
  items: z
    .array(
      z.object({
        description: z.string().min(1),
        quantity: z.number().int().min(1),
        kind: z.enum(['goods', 'service']),
        hours: z.number().optional(),
      }),
    )
    .min(1),
})
const fields = () =>
  fieldsOf(invoice, {
    items: {
      fields: { hours: { visible: { when: 'kind', is: 'service' }, required: { when: 'kind', is: 'service' } } },
    },
  })
const row = (at: number, description: string, quantity: string, kind: string, hours?: string): [string, string][] => [
  [`items.${at}.type`, 'row'],
  [`items.${at}.description`, description],
  [`items.${at}.quantity`, quantity],
  [`items.${at}.kind`, kind],
  ...(hours === undefined ? [] : [[`items.${at}.hours`, hours] as [string, string]]),
]

describe('a list field', () => {
  test("is what z.array(z.object()) becomes, its rows the object's fields", () => {
    const items = fields().find((field) => field.name === 'items')!

    expect(items.type).toBe('list')
    expect(items.blocks![0]!.fields.map((field) => [field.name, field.type])).toEqual([
      ['description', 'text'],
      ['quantity', 'number'],
      ['kind', 'select'],
      ['hours', 'number'],
    ])
  })

  test('is read from its rows, numbers made numbers', async () => {
    const parsed = await parse(
      { schema: invoice, fields: fields() },
      form([['customer', 'Ada'], ...row(0, 'Desk', '2', 'goods'), ...row(1, 'Fitting', '1', 'service', '3')]),
    )

    expect(parsed).toEqual({
      ok: true,
      values: {
        customer: 'Ada',
        items: [
          { description: 'Desk', quantity: 2, kind: 'goods' },
          { description: 'Fitting', quantity: 1, kind: 'service', hours: 3 },
        ],
      },
    } as never)
  })

  test('is refused where the row shows it', async () => {
    const parsed = await parse(
      { schema: invoice, fields: fields() },
      form([['customer', 'Ada'], ...row(0, 'Desk', '2', 'goods'), ...row(1, 'Chair', '0', 'goods')]),
    )

    expect(parsed.ok).toBe(false)
    expect(Object.keys((parsed as { errors: Record<string, string[]> }).errors)).toEqual(['items.1.quantity'])
  })

  test("with no rows is the schema's to refuse", async () => {
    const parsed = await parse({ schema: invoice, fields: fields() }, form([['customer', 'Ada']]))

    expect(parsed.ok).toBe(false)
    expect(Object.keys((parsed as { errors: Record<string, string[]> }).errors)).toEqual(['items'])
  })

  test("decides a row's conditions from its own row", async () => {
    // Hours sent for goods is dropped, as the browser would have hidden it; a service without hours is refused.
    const dropped = await parse(
      { schema: invoice, fields: fields() },
      form([['customer', 'Ada'], ...row(0, 'Desk', '2', 'goods', '9'), ...row(1, 'Fitting', '1', 'service', '3')]),
    )

    expect((dropped as { values: { items: unknown[] } }).values.items[0]).toEqual({
      description: 'Desk',
      quantity: 2,
      kind: 'goods',
    })

    const refused = await parse(
      { schema: invoice, fields: fields() },
      form([['customer', 'Ada'], ...row(0, 'Desk', '2', 'goods'), ...row(1, 'Fitting', '1', 'service')]),
    )

    expect(refused).toEqual({ ok: false, errors: { 'items.1.hours': ['Fill in this field.'] } } as never)
  })

  test('does not nest, and keeps no write-only field in a row', () => {
    const nested = z.object({
      groups: z.array(z.object({ name: z.string(), members: z.array(z.object({ email: z.string() })) })),
    })

    expect(() => fieldsOf(nested)).toThrow('they do not nest')

    const secret = z.object({ keys: z.array(z.object({ name: z.string(), token: z.string() })) })

    expect(() => fieldsOf(secret, { keys: { fields: { token: { writeOnly: true } } } })).toThrow('a row is saved whole')

    expect(() =>
      defineBlock({
        name: 'faq',
        form: z.object({ questions: z.array(z.object({ q: z.string() })) }),
        render: () => null,
      }),
    ).toThrow('blocks do not nest')
  })

  test('is drawn as its rows, each row reading its own conditions', async () => {
    const stream = await renderToReadableStream(
      <ResourceForm
        action={async () => undefined}
        fields={fields()}
        values={{
          customer: 'Ada',
          items: [
            { description: 'Desk', quantity: 2, kind: 'goods' },
            { description: 'Fitting', quantity: 1, kind: 'service', hours: 3 },
          ],
        }}
        submit="Save"
        cancel="/admin/invoices"
      />,
    )

    await stream.allReady
    const html = await new Response(stream).text()
    const around = (name: string) => {
      const start = html.lastIndexOf('<fieldset', html.indexOf(`name="${name}"`))

      return html.slice(start, html.indexOf('>', start) + 1)
    }

    expect(html).toContain('name="items.0.type" value="row"')
    expect(html).toContain('name="items.1.description" value="Fitting"')
    expect(html).toContain('Row 2')
    expect(html).toContain('Add row')
    expect(around('items.0.hours')).toContain('hidden')
    expect(around('items.1.hours')).not.toContain('hidden')
  })
})

describe("a unique field in a list's rows", () => {
  const owners = z.object({
    owners: z.array(z.object({ person: z.enum(['ada', 'grace', 'alan']), share: z.number() })),
  })
  const fields = () => fieldsOf(owners, { owners: { fields: { person: { unique: true } } } })
  const owner = (at: number, person: string, share: string): [string, string][] => [
    [`owners.${at}.type`, 'row'],
    [`owners.${at}.person`, person],
    [`owners.${at}.share`, share],
  ]

  test('refuses the second row to pick a value', async () => {
    expect(
      await parse({ schema: owners, fields: fields() }, form([...owner(0, 'ada', '50'), ...owner(1, 'grace', '50')])),
    ).toMatchObject({ ok: true })
    expect(
      await parse(
        { schema: owners, fields: fields() },
        form([...owner(0, 'ada', '50'), ...owner(1, 'grace', '25'), ...owner(2, 'ada', '25')]),
      ),
    ).toEqual({
      ok: false,
      errors: { 'owners.2.person': ['Another row already has this.'] },
    } as never)
  })

  test("is for a select in a list's rows", () => {
    expect(() => fieldsOf(z.object({ person: z.enum(['ada']) }), { person: { unique: true } })).toThrow(
      "is unique, which is for a select in a list's rows",
    )
    expect(() => fieldsOf(owners, { owners: { fields: { share: { unique: true } } } })).toThrow(
      'give it options or a relation',
    )
  })
})
