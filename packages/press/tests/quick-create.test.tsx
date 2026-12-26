// A resource created in a sheet: New on its list page opens its create form
// over the table, and a relation select pointing at it gets a + that creates
// one and picks it. The save is the create page's - permission, schema,
// tenant - answering the option instead of going to a page.

import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { draw } from './draw'
import { isActionValidationError } from '@rsc-kit/core/action'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { quickCreateRecord } from './acting'
import { definePanel } from '../src/admin/panel'
import type { FormProps, IndexButtonsProps } from '../src/admin/theme'
import { memorySource } from '../src/memory'
import { defineResource } from '../src/resource'
import type { Permission } from '../src/resource'
import { ResourceForm } from '../src/shadcn/resource-form'
import { theme } from './theme'

type Category = { id: number; name: string; parentId?: number }
type Product = { id: number; name: string; categoryId: number }

const categoryForm = z.object({ name: z.string().min(2), parentId: z.number().int().optional() })
const productForm = z.object({ name: z.string(), categoryId: z.number().int() })

let panels = 0

function shop({ quickCreate = true, create = true as Permission } = {}) {
  const path = `/qc-${++panels}`
  const categories = defineResource<Category>()({
    name: 'categories',
    singular: 'Category',
    key: 'id',
    title: 'name',
    source: memorySource<Category, z.infer<typeof categoryForm>>([{ id: 1, name: 'Lamps' }], 'id', (id, values) => ({
      id,
      ...values,
    })),
    table: (col) => [col.text('name')],
    form: categoryForm,
    // A relation inside the sheet's form gets no + of its own.
    fields: { parentId: { relation: 'categories' } },
    can: { create },
    quickCreate,
  })
  const products = defineResource<Product>()({
    name: 'products',
    key: 'id',
    title: 'name',
    source: memorySource<Product, z.infer<typeof productForm>>([], 'id', (id, values) => ({ id, ...values })),
    table: (col) => [col.text('name')],
    form: productForm,
    fields: { categoryId: { relation: 'categories' } },
  })
  const drawn: { form?: FormProps; buttons?: IndexButtonsProps } = {}
  const panel = definePanel({
    theme: {
      ...theme,
      Form: (props) => ((drawn.form = props), null),
      IndexButtons: (props) => ((drawn.buttons = props), null),
    },
    path,
    resources: [products, categories],
  })

  return { path, panel, drawn, categories }
}

const visit = <T,>(url: string, run: () => Promise<T>) =>
  withRequest(new Request(`http://panel.test${url}`), () => withCache(run))

async function drawnPage(page: unknown, url: string) {
  await visit(url, () => draw(page))
}

async function productForm_({ path, panel, drawn }: ReturnType<typeof shop>): Promise<FormProps> {
  await drawnPage(
    panel.Create({
      params: Promise.resolve({ resource: 'products' }),
      searchParams: Promise.resolve(undefined as never),
    }) as never,
    `${path}/products/new`,
  )

  return drawn.form!
}

async function categoriesIndex({ path, panel, drawn }: ReturnType<typeof shop>): Promise<IndexButtonsProps> {
  const page = (panel.Index as (props: unknown) => ReactElement<{ children: ReactElement }>)({
    params: Promise.resolve({ resource: 'categories' }),
    searchParams: Promise.resolve({ dir: 'asc', page: 1 }),
  })

  await drawnPage(page, `${path}/categories`)

  return drawn.buttons!
}

const posted = (entries: [string, string][]) => {
  const data = new FormData()

  for (const [name, value] of entries) data.append(name, value)

  return data
}

describe('a resource with quickCreate', () => {
  test('gives a relation to it a + with its create form, whose own relations get none', async () => {
    const form = await productForm_(shop())
    const category = form.fields.find((field) => field.name === 'categoryId')!

    expect(category.quick).toMatchObject({ title: 'New category', submit: 'Create category' })
    expect(category.quick!.fields.map((field) => field.name)).toEqual(['name', 'parentId'])
    expect(category.quick!.fields[1]!.quick).toBeUndefined()
    expect(category.quick!.fields[1]!.options).toEqual([{ value: '1', label: 'Lamps' }])
    expect(form.fields.find((field) => field.name === 'name')!.quick).toBeUndefined()
  })

  test('gives its list page New with the sheet, still a link to the create page', async () => {
    const index = await categoriesIndex(shop())

    expect(index.create).toMatchObject({
      href: expect.stringMatching(/\/categories\/new$/),
      label: 'New category',
      quick: { title: 'New category' },
    })
  })

  test('offers neither to a visitor who may not create there', async () => {
    const refused = shop({ create: false })

    expect((await productForm_(refused)).fields.find((field) => field.name === 'categoryId')!.quick).toBeUndefined()
    expect((await categoriesIndex(refused)).create).toBeUndefined()
  })

  test('saves from a relation as the create page does, and answers the option to pick', async () => {
    const { path, categories } = shop()

    expect(await quickCreateRecord(path, 'categories', 'pick', posted([['name', 'Desks']]))).toEqual({
      value: '2',
      label: 'Desks',
    })
    expect((await categories.source.find('2', { tenant: null }))?.name).toBe('Desks')
  })

  test('refuses what the schema refuses, under the field, saving nothing', async () => {
    const { path, categories } = shop()
    const refusal = await quickCreateRecord(path, 'categories', 'pick', posted([['name', 'D']])).then(
      () => null,
      (error: unknown) => (isActionValidationError(error) ? Object.keys(error.errors) : null),
    )

    expect(refusal).toEqual(['name'])
    expect(await categories.source.find('2', { tenant: null })).toBeNull()
  })

  test('saves from the list page, refreshing the table rather than answering an option', async () => {
    const { path, categories } = shop()

    let cookie = ''
    const answered = await withRequest(new Request(`http://panel.test${path}/categories`), () =>
      withResponseDraft(({ taken }) =>
        withCache(() => quickCreateRecord(path, 'categories', 'list', posted([['name', 'Desks']]))).finally(
          () => (cookie = decodeURIComponent(taken().get('set-cookie') ?? '')),
        ),
      ),
    )

    expect(answered).toBeUndefined()
    expect(cookie).toContain('Category created.')
    expect((await categories.source.find('2', { tenant: null }))?.name).toBe('Desks')
  })

  test('is refused to a visitor who may not create, the button not being the guard', async () => {
    const { path } = shop({ create: false })

    await expect(quickCreateRecord(path, 'categories', 'pick', posted([['name', 'Desks']]))).rejects.toThrow(
      'not allowed to create categories',
    )
  })
})

describe('a resource without it', () => {
  test("gives no +, a plain New, and refuses the sheet's save", async () => {
    const plain = shop({ quickCreate: false })

    expect((await productForm_(plain)).fields.find((field) => field.name === 'categoryId')!.quick).toBeUndefined()
    expect((await categoriesIndex(plain)).create).not.toHaveProperty('quick')
    await expect(quickCreateRecord(plain.path, 'categories', 'pick', posted([['name', 'Desks']]))).rejects.toThrow(
      'not created in a sheet',
    )
  })
})

describe('defining quickCreate', () => {
  const define =
    (form: z.ZodObject, fields: object = {}, readOnly = false) =>
    () =>
      defineResource<{ id: number }>()({
        name: 'things',
        key: 'id',
        title: 'id',
        source: memorySource<{ id: number }, never>([], 'id', (id) => ({ id })),
        table: (col) => [col.text('id')],
        form,
        fields: fields as never,
        readOnly,
        quickCreate: true,
      })

  test("refuses a form with a file, in a list's rows too, and a read-only resource", () => {
    expect(define(z.object({ logo: z.url() }), { logo: { type: 'image', storage: { put: async () => '' } } })).toThrow(
      'quickCreate needs a form without files',
    )
    expect(
      define(z.object({ rows: z.array(z.object({ doc: z.url() })) }), {
        rows: { fields: { doc: { type: 'file', storage: { put: async () => '' } } } },
      }),
    ).toThrow('and rows has one')
    expect(define(z.object({ rows: z.array(z.object({ a: z.string() })) }))().quickCreate).toBe(true)
    expect(define(z.object({ name: z.string() }), {}, true)).toThrow('a read-only resource has nothing to quickCreate')
    expect(define(z.object({ name: z.string() }))().quickCreate).toBe(true)
  })
})

describe('the sheet', () => {
  // The sheet's beside the page's, and a page's beside the one just left, kept hidden.
  test('every form draws its fields under ids of its own', async () => {
    const form = {
      action: async () => undefined,
      fields: [{ name: 'name', label: 'Name', type: 'text' as const, required: true }],
      values: {},
      submit: 'Save',
      cancel: '/',
    }
    const html = renderToStaticMarkup(
      <>
        <ResourceForm {...form} />
        <ResourceForm {...form} />
        <ResourceForm {...form} sheet={{ onCancel: () => {}, onSuccess: () => {} }} />
      </>,
    )
    const ids = [...html.matchAll(/<input[^>]* id="([^"]*field-name)"/g)].map(([, id]) => id!)

    expect(new Set(ids).size).toBe(3)
    for (const id of ids) expect(html).toContain(`for="${id}"`)
    // Cancel goes to a page, and is announced as the link it is.
    expect(html).toMatch(/<a [^>]*href="\/"/)
    expect(html).not.toMatch(/<a [^>]*role="button"/)
  })
})

describe('a resource named in the plural', () => {
  test('is called one of it in the sheet and the toast: a category, not a categorie', () => {
    const named = (name: string) =>
      defineResource<Category>()({
        name,
        key: 'id',
        title: 'name',
        source: memorySource<Category, z.infer<typeof categoryForm>>([], 'id', (id, values) => ({ id, ...values })),
        table: (col) => [col.text('name')],
        form: categoryForm,
      }).singular

    expect(named('categories')).toBe('Category')
    expect(named('products')).toBe('Product')
    expect(named('staff')).toBe('Staff')
  })
})
