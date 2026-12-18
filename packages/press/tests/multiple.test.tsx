// A select of several: tags from an enum, or the categories a product is in.
// Each pick is posted under the field's name and saved as an array; a
// relation's picks are ids the browser sent, so each is looked up as the
// visitor, as a single relation's is.

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { isActionValidationError } from '@rsc-kit/core/action'
import { saveRecord } from './acting'
import { memorySource } from '../src/memory'
import { definePanel } from '../src/admin/panel'
import { theme } from './theme'
import { defineResource, fieldsOf, valuesFrom } from '../src/resource'
import type { Tenant } from '../src/resource'
import { perTenant } from '../src/tenant'
import { SelectControl } from '../src/shadcn/field-select'

const posted = (entries: [string, string][]) => {
  const data = new FormData()

  for (const [name, value] of entries) data.append(name, value)

  return data
}

describe('a select of several', () => {
  const schema = z.object({
    tags: z.array(z.enum(['new', 'sale', 'last_few'])),
    sizes: z.array(z.enum(['s', 'm'])).min(1),
  })

  test('is what an array of an enum is drawn as, asked for only when the schema wants at least one', () => {
    const [tags, sizes] = fieldsOf(schema)

    expect(tags).toMatchObject({ name: 'tags', type: 'select', multiple: true, required: false })
    expect(tags!.options).toEqual([
      { value: 'new', label: 'New' },
      { value: 'sale', label: 'Sale' },
      { value: 'last_few', label: 'Last few' },
    ])
    expect(sizes).toMatchObject({ multiple: true, required: true })
  })

  test('is saved as every pick, and as an empty array when there is none', () => {
    const target = { fields: fieldsOf(schema) }

    expect(
      valuesFrom(
        target,
        posted([
          ['tags', 'new'],
          ['tags', 'sale'],
          ['sizes', 'm'],
        ]),
      ),
    ).toEqual({ tags: ['new', 'sale'], sizes: ['m'] })
    expect(valuesFrom(target, posted([]))).toEqual({ tags: [], sizes: [] })
  })

  test('posts each pick under its name, and lists them on its trigger', () => {
    const [tags] = fieldsOf(schema)
    const html = renderToStaticMarkup(
      <SelectControl id="field-tags" field={tags!} value={['new', 'last_few']} invalid={false} />,
    )

    expect(html.match(/<input[^>]*name="tags"[^>]*>/g)?.map((input) => /value="([^"]*)"/.exec(input)?.[1])).toEqual([
      'new',
      'last_few',
    ])
    expect(html).toContain('New, Last few')
  })

  test('with nothing picked says so', () => {
    const [tags] = fieldsOf(schema)

    expect(renderToStaticMarkup(<SelectControl id="field-tags" field={tags!} value={[]} invalid={false} />)).toContain(
      'Choose any',
    )
  })
})

type Category = { id: number; name: string }
type Product = { id: number; name: string; categoryIds: number[] }

const acme: Tenant = { id: 'acme', name: 'Acme' }
const productForm = z.object({ name: z.string().min(1), categoryIds: z.array(z.number().int()) })

const categories = () =>
  defineResource<Category>()({
    name: 'categories',
    key: 'id',
    title: 'name',
    // Acme's are 1 and 2, Globex's 3.
    source: perTenant((tenant) =>
      memorySource<Category, { name: string }>(
        tenant === 'acme'
          ? [
              { id: 1, name: 'Lighting' },
              { id: 2, name: 'Desks' },
            ]
          : [{ id: 3, name: 'Chairs' }],
        'id',
        (id, values) => ({ id, ...values }),
      ),
    ),
    table: (col) => [col.text('name')],
    form: z.object({ name: z.string() }),
  })

const products = () =>
  defineResource<Product>()({
    name: 'products',
    key: 'id',
    title: 'name',
    source: memorySource<Product, z.infer<typeof productForm>>([], 'id', (id, values) => ({ id, ...values })),
    table: (col) => [col.text('name'), col.relation('categoryIds', 'categories')],
    form: productForm,
    fields: { categoryIds: { relation: 'categories' } },
  })

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (isActionValidationError(error) ? error.errors : null),
  )

describe('a relation of several', () => {
  test("is a select of several, its picks converted as a number field's value is", () => {
    const shop = products()

    expect(shop.fields[1]).toMatchObject({
      name: 'categoryIds',
      label: 'Category ids',
      type: 'select',
      relation: 'categories',
      multiple: true,
      numeric: true,
    })
    expect(
      valuesFrom(
        shop,
        posted([
          ['name', 'Lamp'],
          ['categoryIds', '1'],
          ['categoryIds', '2'],
        ]),
      ),
    ).toEqual({ name: 'Lamp', categoryIds: [1, 2] })
  })

  test('takes ids the visitor can see, and refuses a pick from another tenant', async () => {
    const shop = products()

    definePanel({
      theme,
      path: '/m1',
      resources: [shop, categories()],
      tenancy: { tenants: () => [acme], current: () => acme, switch: () => {} },
    })

    expect(
      await refusal(
        saveRecord(
          '/m1',
          'products',
          null,
          posted([
            ['name', 'Lamp'],
            ['categoryIds', '1'],
            ['categoryIds', '3'],
          ]),
        ),
      ),
    ).toEqual({
      categoryIds: ['Choose one of the listed categories.'],
    })

    await saveRecord(
      '/m1',
      'products',
      null,
      posted([
        ['name', 'Lamp'],
        ['categoryIds', '1'],
        ['categoryIds', '2'],
      ]),
    ).catch(() => {})

    expect(
      (await shop.source.list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, { tenant: acme }))
        .rows,
    ).toEqual([{ id: 1, name: 'Lamp', categoryIds: [1, 2] }])
  })
})
