// A resource's form under headings: Details, Pricing, SEO. Layout only - the
// fields, their checks and the save are the same with or without sections -
// so what is tested is that the definition is checked at startup, the fields
// land where the sections say, none is lost, and the panel hands them on.

import { describe, expect, test } from 'bun:test'
import { isValidElement } from 'react'
import type { ReactNode } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { sectionComponent } from '@rsc-kit/core/section'
import { definePanel } from '../src/admin/panel'
import type { AdminTheme, FormProps } from '../src/admin/theme'
import { theme } from './theme'
import { defineResource } from '../src/resource'
import type { FormSection } from '../src/resource'
import { memorySource } from '../src/memory'
import { groupsOf, ResourceForm } from '../src/shadcn/resource-form'

type Product = { id: number; name: string; description: string; price: number; seoTitle: string; sku: string }

const form = z.object({
  name: z.string(),
  description: z.string(),
  price: z.number(),
  seoTitle: z.string(),
  sku: z.string(),
})

const products = (sections?: FormSection[]) =>
  defineResource<Product>()({
    name: 'products',
    key: 'id',
    title: 'name',
    source: memorySource<Product, z.infer<typeof form>>(
      [{ id: 1, name: 'Lamp', description: '', price: 3, seoTitle: '', sku: 'L1' }],
      'id',
      (id, values) => ({ id, ...values }),
    ),
    table: (col) => [col.text('name')],
    form,
    fields: { description: { type: 'textarea' } },
    ...(sections ? { sections } : {}),
  })

const layout: FormSection[] = [
  { title: 'Pricing', fields: ['price'], columns: 2 },
  { title: 'Details', description: 'What the shop shows', fields: ['name', 'description'] },
  { title: 'SEO', fields: ['seoTitle'], collapsed: true },
]

describe('a resource with sections', () => {
  test('keeps them, and a resource without has none', () => {
    expect(products(layout).sections).toEqual(layout)
    expect(products().sections).toEqual([])
  })

  test('is refused at startup for a field it lacks, one named twice, a section with no title or fields, or three columns', () => {
    expect(() => products([{ title: 'Details', fields: ['nmae'] }])).toThrow(
      'a section names nmae, which the form does not have',
    )
    expect(() =>
      products([
        { title: 'A', fields: ['name'] },
        { title: 'B', fields: ['name'] },
      ]),
    ).toThrow('the field name is in two sections')
    expect(() => products([{ title: '', fields: ['name'] }])).toThrow('every section has a title')
    expect(() => products([{ title: 'Empty', fields: [] }])).toThrow('the section Empty names no fields')
    expect(() => products([{ title: 'Wide', fields: ['name'], columns: 3 as never }])).toThrow(
      "the section Wide's columns is 1 or 2",
    )
    expect(() => products([{ title: 'Side', fields: ['name'], aside: 'yes' as never }])).toThrow(
      "the section Side's aside is true or false",
    )
    expect(() => products([{ title: 'Side', fields: ['name'], aside: true }])).toThrow('every section is aside')
  })
})

describe('groupsOf', () => {
  const fields = products().fields

  test("puts each section's fields in its order, and those no section names in a last group with no heading", () => {
    const groups = groupsOf(layout, fields)

    expect(groups.map((group) => [group.section?.title ?? null, group.fields.map((field) => field.name)])).toEqual([
      ['Pricing', ['price']],
      ['Details', ['name', 'description']],
      ['SEO', ['seoTitle']],
      [null, ['sku']],
    ])
  })

  test('passes over a name the form lacks, and a section left with nothing', () => {
    const edit = fields.filter((field) => field.name !== 'price')

    expect(groupsOf(layout, edit).map((group) => group.section?.title ?? null)).toEqual(['Details', 'SEO', null])
  })
})

describe('the drawn form', () => {
  // A stream, not renderToStaticMarkup: a number field's control loads when it is first drawn.
  const draw = async (
    sections?: FormSection[],
    values: Record<string, unknown> = {},
    fields = products().fields,
    more: Partial<FormProps> = {},
  ) => {
    const stream = await renderToReadableStream(
      <ResourceForm
        action={async () => undefined}
        fields={fields}
        values={values}
        {...(sections ? { sections } : {})}
        submit="Save"
        cancel="/admin/products"
        {...more}
      />,
    )

    await stream.allReady

    return new Response(stream).text()
  }

  test('draws a heading per section and every field once, a collapsed one closed', async () => {
    const html = await draw(layout)

    for (const heading of ['Pricing', 'Details', 'What the shop shows', 'SEO']) expect(html).toContain(heading)
    for (const name of ['name', 'description', 'price', 'seoTitle', 'sku'])
      expect(html.split(`name="${name}"`).length - 1).toBe(1)
    expect(html).toMatch(/<details class="[^"]*"><summary/)
    expect(html.match(/type="submit"/g)?.length).toBe(1)
  })

  test('two columns put a textarea across both', async () => {
    const html = await draw([{ title: 'Details', fields: ['name', 'description'], columns: 2 }])

    expect(html).toContain('@lg/section:grid-cols-2')
    expect(html).toMatch(/class="@lg\/section:col-span-2"><[^>]*data-slot="field"[\s\S]*?name="description"/)
  })

  test('a section whose every field a condition hides is out of sight, its fields still there', async () => {
    const fields = products().fields.map((field) =>
      field.name === 'price' || field.name === 'name' ? { ...field, visible: { when: 'sku', is: 'L1' } } : field,
    )
    const card = (html: string, title: string) =>
      html
        .slice(0, html.indexOf(`>${title}<`))
        .split('<div data-slot="card" ')
        .pop()!
        .match(/class="([^"]*)"/)![1]!
        .split(' ')
    const [unmet, met] = [await draw(layout, { sku: 'L2' }, fields), await draw(layout, { sku: 'L1' }, fields)]

    expect([card(unmet, 'Pricing'), card(met, 'Pricing')].map((names) => names.includes('hidden'))).toEqual([
      true,
      false,
    ])
    expect(unmet).toContain('name="price"')
    // Details has a field that still shows.
    expect(card(unmet, 'Details')).not.toContain('hidden')
  })

  test('fields pair up where a section is wide enough, unless it says one column', async () => {
    const auto = '@3xl/section:grid-cols-2'

    expect(await draw()).toContain(auto)
    expect(await draw([{ title: 'All', fields: ['name', 'description', 'price', 'seoTitle', 'sku'] }])).toContain(auto)
    expect(
      await draw([{ title: 'All', fields: ['name', 'description', 'price', 'seoTitle', 'sku'], columns: 1 }]),
    ).not.toContain(auto)
  })

  test('an aside section is drawn in the column beside the rest, its fields once and in the same form', async () => {
    const html = await draw([{ title: 'Pricing', fields: ['price'], aside: true }, ...layout.slice(1)])
    const column = html.indexOf('data-slot="form-aside"')

    expect(column).toBeGreaterThan(html.indexOf('name="sku"'))
    expect(html.indexOf('name="price"')).toBeGreaterThan(column)
    expect(html.split('name="price"').length - 1).toBe(1)
    expect(html.indexOf('type="submit"')).toBeGreaterThan(html.indexOf('name="price"'))
    expect(await draw(layout)).not.toContain('data-slot="form-aside"')
  })

  test('the column takes no room while a condition hides every section in it', async () => {
    const sections = [{ title: 'Pricing', fields: ['price'], aside: true }, ...layout.slice(1)]
    const fields = products().fields.map((field) =>
      field.name === 'price' ? { ...field, visible: { when: 'sku', is: 'L1' } } : field,
    )
    const hides = async (sku: string) =>
      /data-slot="form-aside" class="[^"]*not-has-/.test(await draw(sections, { sku }, fields))

    expect([await hides('L2'), await hides('L1')]).toEqual([true, false])
  })

  test('a form in steps has no column: an aside section is a step like the others', async () => {
    const sections = [{ title: 'Pricing', fields: ['price'], aside: true }, ...layout.slice(1)]

    expect(await draw(sections, {}, products().fields, { steps: true })).not.toContain('data-slot="form-aside"')
  })

  test('without sections it is the one card it was', async () => {
    const html = await draw()

    expect(html).not.toContain('<details')
    expect(html).not.toContain('@lg/section:grid-cols-2')
  })
})

describe('the panel', () => {
  async function drawnBy(node: ReactNode, found: { props?: FormProps }, Form: unknown): Promise<void> {
    if (Array.isArray(node)) {
      for (const child of node) await drawnBy(child, found, Form)
      return
    }

    if (!isValidElement(node)) return

    const props = node.props as Record<string, unknown>

    if (node.type === Form) {
      found.props = props as unknown as FormProps
      return
    }

    if (typeof node.type === 'function') {
      const component = (sectionComponent(node.type) ?? node.type) as (props: unknown) => ReactNode

      await drawnBy(await component(props), found, Form)
      return
    }

    for (const value of Object.values(props)) await drawnBy(value as ReactNode, found, Form)
  }

  test('hands the sections to the theme on the create and edit pages, and none when there are none', async () => {
    const Form = () => null
    const captured: AdminTheme = { ...theme, Form: Form as never }
    const at = async (path: string, sections: FormSection[] | undefined, render: 'Create' | 'Edit') => {
      const panel = definePanel({ theme: captured, path, resources: [products(sections)] })
      const Page = panel[render] as (props: unknown) => ReactNode
      const found: { props?: FormProps } = {}

      await withRequest(new Request(`http://panel.test${path}`), () =>
        withCache(() =>
          drawnBy(
            Page({ params: Promise.resolve({ resource: 'products', id: '1' }), searchParams: Promise.resolve({}) }),
            found,
            Form,
          ),
        ),
      )

      return found.props
    }

    expect((await at('/s-create', layout, 'Create'))?.sections).toEqual(layout)
    expect((await at('/s-edit', layout, 'Edit'))?.sections).toEqual(layout)
    const plain = await at('/s-none', undefined, 'Create')

    expect(plain?.fields.map((field) => field.name)).toContain('sku')
    expect(plain).not.toHaveProperty('sections')
  })
})
