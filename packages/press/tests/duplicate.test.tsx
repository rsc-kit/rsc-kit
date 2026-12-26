// A Duplicate is the create form filled from a record: nothing is saved
// until the editor creates it. What would leave two records sharing one
// thing - a stored file, a unique sku - is not copied, nor is a write-only
// field, which never reaches a form at all.

import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import * as z from 'zod'
import { draw, text } from './draw'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { defineBlock } from '../src/blocks'
import { definePanel } from '../src/admin/panel'
import type { RecordButtonsProps, FormProps, PageProps, TableProps } from '../src/admin/theme'
import { memorySource } from '../src/memory'
import { copyOf, defineResource, fieldsOf } from '../src/resource'
import type { Permission, SourceContext } from '../src/resource'
import { theme } from './theme'

type Product = {
  id: number
  name: string
  sku: string
  cover?: string
  token?: string
  tags: string[]
  body?: unknown[]
}

const storage = { put: async () => 'https://cdn.test/new.png' }
const hero = defineBlock({
  name: 'hero',
  form: z.object({ title: z.string(), image: z.url() }),
  fields: { image: { type: 'image', storage } },
  render: () => null,
})
const form = z.object({
  name: z.string(),
  sku: z.string(),
  cover: z.url().optional(),
  token: z.string().optional(),
  tags: z.array(z.enum(['new', 'sale'])),
  body: z.array(z.any()).optional(),
})

const lamp: Product = {
  id: 1,
  name: 'Arc lamp',
  sku: 'ARC-1',
  cover: 'https://cdn.test/arc.png',
  token: 'sk-live-1',
  tags: ['sale'],
  body: [{ type: 'hero', data: { title: 'Bright', image: 'https://cdn.test/hero.png' } }],
}

let panels = 0

function shop({
  duplicate = { except: ['sku'] } as boolean | { except: string[] },
  create = true as Permission,
  asked = [] as SourceContext[],
} = {}) {
  const path = `/dup-${++panels}`
  const source = memorySource<Product, z.infer<typeof form>>(
    [{ ...lamp }],
    'id',
    (id, values) => ({ id, ...values }) as Product,
  )
  const products = defineResource<Product>()({
    name: 'products',
    key: 'id',
    title: 'name',
    source: {
      ...source,
      find: (id: string, context: SourceContext) => (asked.push(context), source.find(id, context)),
    },
    table: (col) => [col.text('name')],
    form,
    fields: { cover: { type: 'image', storage }, token: { writeOnly: true }, body: { blocks: [hero] } },
    can: { create },
    duplicate,
  })
  const drawn: { forms: FormProps[]; buttons: RecordButtonsProps[] } = { forms: [], buttons: [] }
  const panel = definePanel({
    theme: {
      ...theme,
      Form: (props) => (drawn.forms.push(props), null),
      RecordButtons: (props) => (drawn.buttons.push(props), null),
    },
    path,
    resources: [products],
  })

  return { path, panel, drawn }
}

const visit = <T,>(url: string, run: () => Promise<T>) =>
  withRequest(new Request(`http://panel.test${url}`), () => withCache(run))

/** The create page's form, at /new with this query, and the description over it. */
async function created(
  { path, panel, drawn }: ReturnType<typeof shop>,
  search: unknown,
): Promise<FormProps & { description: string }> {
  return visit(`${path}/products/new`, async () => {
    const page = await draw(
      panel.Create({
        params: Promise.resolve({ resource: 'products' }),
        searchParams: Promise.resolve(search as never),
      }),
    )
    // The plain description is the shell's; a duplicate's replaces it once the query is read.
    const heading = page.findLast((piece) => piece.type === theme.Page)!.props as unknown as PageProps

    return { ...drawn.forms.at(-1)!, description: await text(heading.description) }
  })
}

/** What an edit page offers beside its heading. */
async function edited({ path, panel, drawn }: ReturnType<typeof shop>): Promise<RecordButtonsProps> {
  await visit(`${path}/products/1/edit`, () =>
    draw(
      panel.Edit({
        params: Promise.resolve({ resource: 'products', id: '1' }),
        searchParams: Promise.resolve(undefined as never),
      }),
    ),
  )

  return drawn.buttons.at(-1)!
}

async function tableOf({ path, panel }: ReturnType<typeof shop>): Promise<TableProps> {
  const boundary = (panel.Table as (props: unknown) => ReactElement<{ children: ReactElement }>)({
    params: Promise.resolve({ resource: 'products' }),
    searchParams: Promise.resolve({ dir: 'asc', page: 1 }),
  })
  const body = boundary.props.children

  return (
    await visit(`${path}/products`, async () =>
      (body.type as (props: unknown) => Promise<ReactElement<TableProps>>)(body.props),
    )
  ).props
}

describe('a resource that offers Duplicate', () => {
  test('fills the create form from the record, leaving out files, write-only fields and except', async () => {
    const asked: SourceContext[] = []
    const form = await created(shop({ asked }), { from: '1' })

    expect(form.values).toEqual({
      name: 'Arc lamp',
      tags: ['sale'],
      body: [{ type: 'hero', data: { title: 'Bright' } }],
    })
    expect(form.record).toBeNull()
    expect(form.description).toBe('A copy of Arc lamp. Nothing is saved until you create it.')
    // Looked up as the visitor: the same context a list or an edit is given.
    expect(asked).toHaveLength(1)
  })

  test('reads ?from= whether the route validates its query or hands over URLSearchParams', async () => {
    const form = await created(shop(), new URLSearchParams('from=1'))

    expect(form.values).toMatchObject({ name: 'Arc lamp' })
  })

  test('starts an empty form for a record it cannot find, and for no ?from=', async () => {
    expect((await created(shop(), { from: '99' })).values).toEqual({})
    expect((await created(shop(), {})).values).toEqual({})
    expect((await created(shop(), undefined)).values).toEqual({})
  })

  test('offers Duplicate in each row and on the edit page', async () => {
    const offered = shop()
    const table = await tableOf(offered)

    expect(table.rows[0]!.duplicate).toBe(`${offered.path}/products/new?from=1`)
    expect((await edited(offered)).duplicate).toBe(`${offered.path}/products/new?from=1`)
  })

  test('offers nothing to a visitor who may not create', async () => {
    const refused = shop({ create: false })

    expect((await tableOf(refused)).rows[0]!.duplicate).toBeUndefined()
    expect((await edited(refused)).duplicate).toBeUndefined()
  })
})

describe('a resource that does not', () => {
  test('offers no Duplicate, and ignores ?from=', async () => {
    const plain = shop({ duplicate: false })

    expect((await tableOf(plain)).rows[0]!.duplicate).toBeUndefined()
    expect((await edited(plain)).duplicate).toBeUndefined()
    expect((await created(plain, { from: '1' })).values).toEqual({})
  })
})

describe('defining Duplicate', () => {
  const define =
    (duplicate: unknown, readOnly = false) =>
    () =>
      defineResource<Product>()({
        name: 'products',
        key: 'id',
        title: 'name',
        source: memorySource<Product, z.infer<typeof form>>([], 'id', (id, values) => ({ id, ...values }) as Product),
        table: (col) => [col.text('name')],
        form,
        readOnly,
        duplicate: duplicate as never,
      })

  test('refuses an except naming a field the form lacks, and a read-only resource', () => {
    expect(define({ except: ['slug'] })).toThrow("duplicate's except names slug")
    expect(define(true, true)).toThrow('a read-only resource')
    expect(define({ except: ['sku'] })().duplicate).toEqual({ except: ['sku'] })
    expect(define(true)().duplicate).toEqual({ except: [] })
    expect(define(undefined)().duplicate).toBeNull()
  })
})

describe('copyOf', () => {
  test("copies a list's rows, leaving a file out of each", () => {
    const fields = fieldsOf(z.object({ rows: z.array(z.object({ label: z.string(), file: z.url() })) }), { rows: {} })
    const list = fields[0]!
    const file = list.blocks![0]!.fields.find((field) => field.name === 'file')!

    file.type = 'file'

    expect(copyOf(fields, { rows: [{ label: 'A', file: 'https://cdn.test/a' }] })).toEqual({ rows: [{ label: 'A' }] })
  })
})
