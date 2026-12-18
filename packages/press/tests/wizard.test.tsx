// A create form in steps: a resource's, and a blueprint's on a page. Each
// step is a section, Next asks the server about that step's fields before
// the next is shown - the save's own checks, with nothing written or stored -
// and the last step sends the whole form.

import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { checksEarly } from '@rsc-kit/core/action'
import { withCache } from '@rsc-kit/core/cache'
import { beginCheck, endCheck, withRequest } from '@rsc-kit/core/request'
import * as admin from '../src/admin/actions'
import * as forms from '../src/forms/actions'
import { definePanel } from '../src/admin/panel'
import type { FormProps } from '../src/admin/theme'
import { defineBlueprint } from '../src/forms/blueprint'
import type { FormProps as BlueprintProps, FormsTheme } from '../src/forms/theme'
import { memorySource } from '../src/memory'
import { defineResource } from '../src/resource'
import type { Field } from '../src/resource'
import { BlueprintForm } from '../src/shadcn/blueprint-form'
import { checkedNames, stepsOf } from '../src/shadcn/steps'
import { theme } from './theme'

type Product = { id: number; name: string; sku: string; price: number; notes?: string }

const productForm = z.object({
  name: z.string().min(2),
  sku: z.string().min(3),
  price: z.number().min(1),
  notes: z.string().optional(),
})
const sections = [
  { title: 'Details', fields: ['name', 'sku'] },
  { title: 'Pricing', fields: ['price'] },
]

let panels = 0

function shop() {
  const path = `/wz-${++panels}`
  const products = defineResource<Product>()({
    name: 'products',
    key: 'id',
    title: 'name',
    source: memorySource<Product, z.infer<typeof productForm>>([], 'id', (id, values) => ({ id, ...values })),
    table: (col) => [col.text('name')],
    form: productForm,
    sections,
    steps: true,
  })
  const drawn: { form?: FormProps } = {}
  const panel = definePanel({
    theme: { ...theme, Form: (props) => ((drawn.form = props), null) },
    path,
    resources: [products],
  })

  return { path, panel, drawn, products }
}

const visit = <T,>(url: string, run: () => Promise<T>) =>
  withRequest(new Request(`http://panel.test${url}`), () => withCache(run))

async function drawnPage(page: ReactElement<{ children: ReactElement }>, url: string) {
  const body = page.props.children
  const drawn = await visit(url, () => (body.type as (props: unknown) => Promise<ReactElement>)(body.props))

  ;(drawn.type as (props: unknown) => unknown)(drawn.props)
}

const posted = (values: Record<string, string>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(values)) data.set(name, value)

  return data
}

/** What core's checkOnly does with a Next: the action run as a check, its refusal read. */
async function asked(action: (...args: never[]) => Promise<unknown>, args: unknown[], fields: string[]) {
  return withRequest(new Request('http://panel.test/_rsc/action', { method: 'POST' }), () =>
    withCache(async () => {
      beginCheck(fields, null)

      try {
        const result =
          (await (action as (...a: unknown[]) => Promise<{ validationErrors?: Record<string, string[]> } | undefined>)(
            ...args,
          )) ?? {}

        return result.validationErrors ?? {}
      } finally {
        endCheck()
      }
    }),
  )
}

describe('a resource with steps', () => {
  test('draws its create page in steps, and its edit page as sections', async () => {
    const { path, panel, drawn, products } = shop()

    await drawnPage(
      panel.Create({
        params: Promise.resolve({ resource: 'products' }),
        searchParams: Promise.resolve(undefined as never),
      }) as never,
      `${path}/products/new`,
    )
    expect(drawn.form).toMatchObject({ steps: true, sections })

    await products.source.create({ name: 'Lamp', sku: 'LMP', price: 5 }, { tenant: null })
    await drawnPage(
      panel.Edit({
        params: Promise.resolve({ resource: 'products', id: '1' }),
        searchParams: Promise.resolve(undefined as never),
      }) as never,
      `${path}/products/1`,
    )
    expect(drawn.form!.steps).toBeUndefined()
    expect(drawn.form!.sections).toEqual(sections)
  })

  test("its save answers a step's check with that step's refusals, and writes nothing", async () => {
    const { path, products } = shop()

    expect(checksEarly(admin.saveRecord)).toBe(true)

    const errors = await asked(
      admin.saveRecord,
      [path, 'products', null, posted({ name: 'L', sku: 'LMP' })],
      ['name', 'sku'],
    )

    expect(Object.keys(errors)).toContain('name')
    expect(errors.sku).toBeUndefined()

    // Every field this step has is right; the price a later step asks for
    // is core's to leave out of the answer, and still nothing is saved.
    const passing = await asked(
      admin.saveRecord,
      [path, 'products', null, posted({ name: 'Lamp', sku: 'LMP', price: '3' })],
      ['name', 'sku'],
    )

    expect(passing).toEqual({})
    expect(await products.source.find('1', { tenant: null })).toBeNull()
  })

  test('is refused without sections, or a form to draw', () => {
    const base = {
      name: 'things',
      key: 'id',
      title: 'name',
      source: memorySource<Product, z.infer<typeof productForm>>([], 'id', (id, values) => ({ id, ...values })),
      table: (col: never) => [],
      form: productForm,
    } as const

    expect(() => defineResource<Product>()({ ...base, table: () => [], steps: true })).toThrow(
      'steps are its sections, and it has none',
    )
    expect(() =>
      defineResource<Product>()({ ...base, table: () => [], sections, steps: true, readOnly: true }),
    ).toThrow('no form to draw in steps')
  })
})

describe('the steps', () => {
  const field = (name: string, type: Field['type'] = 'text') => ({ name, label: name, type, required: false }) as Field

  test('are the sections, the fields named in none joining the last', () => {
    const steps = stepsOf([
      { section: sections[0]!, fields: [field('name')] },
      { section: sections[1]!, fields: [field('price')] },
      { section: null, fields: [field('notes')] },
    ])

    expect(steps.map((step) => [step.section?.title, step.fields.map((f) => f.name)])).toEqual([
      ['Details', ['name']],
      ['Pricing', ['price', 'notes']],
    ])
  })

  test("ask about a block's own fields as the server names them", () => {
    expect(checkedNames([field('name'), field('content', 'blocks'), field('items', 'list')])).toEqual([
      'name',
      'content',
      'content.*.*',
      'items',
      'items.*.*',
    ])
  })
})

describe('a blueprint with steps', () => {
  const form = z.object({ name: z.string().min(2), email: z.email(), plan: z.string().min(1) })
  const drawn: { props?: BlueprintProps } = {}
  const capture: FormsTheme = { BlueprintForm: (props) => ((drawn.props = props), null) }

  test('draws its create form in steps, and an edit as sections', () => {
    const signup = defineBlueprint({
      name: 'wz-signup',
      form,
      theme: capture,
      sections: [
        { title: 'You', fields: ['name', 'email'] },
        { title: 'Plan', fields: ['plan'] },
      ],
      steps: true,
      handle: () => {},
      update: () => {},
    })

    renderToStaticMarkup(<signup.Form />)
    expect(drawn.props).toMatchObject({ steps: true, sections: [{ title: 'You' }, { title: 'Plan' }] })

    renderToStaticMarkup(<signup.Form id="1" values={{ name: 'Ada' }} />)
    expect(drawn.props!.steps).toBeUndefined()
    expect(drawn.props!.sections).toHaveLength(2)
  })

  test("its submit answers a step's check, and handles nothing", async () => {
    const sent: unknown[] = []

    defineBlueprint({
      name: 'wz-check',
      form,
      theme: capture,
      sections: [{ title: 'You', fields: ['name', 'email'] }],
      steps: true,
      handle: (values) => void sent.push(values),
    })

    const errors = await asked(
      forms.submitForm,
      ['wz-check', null, posted({ name: 'Ada', email: 'nope' })],
      ['name', 'email'],
    )

    expect(Object.keys(errors)).toContain('email')
    expect(errors.name).toBeUndefined()
    expect(
      await asked(
        forms.submitForm,
        ['wz-check', null, posted({ name: 'Ada', email: 'ada@example.com' })],
        ['name', 'email'],
      ),
    ).not.toHaveProperty('name')
    expect(sent).toEqual([])
  })

  test('is refused a section naming a field the form lacks', () => {
    expect(() =>
      defineBlueprint({
        name: 'wz-bad',
        form,
        theme: capture,
        sections: [{ title: 'You', fields: ['nope'] }],
        handle: () => {},
      }),
    ).toThrow('a section names nope')
  })

  test('gives a resource drawing it its sections and steps', () => {
    const blueprint = defineBlueprint({
      name: 'wz-panel',
      form,
      sections: [{ title: 'You', fields: ['name', 'email'] }],
      steps: true,
      handle: () => {},
      update: () => {},
    })
    const resource = defineResource<{ id: number; name: string }>()({
      name: 'signups',
      key: 'id',
      title: 'name',
      source: memorySource([], 'id', (id, values) => ({ id, ...(values as object) })) as never,
      table: (col) => [col.text('name')],
      form: blueprint,
    })

    expect(resource.steps).toBe(true)
    expect(resource.sections.map((section) => section.title)).toEqual(['You'])
  })

  test('draws every step before it hydrates, with the one button that sends', () => {
    const fields: Field[] = [
      { name: 'name', label: 'Name', type: 'text', required: true },
      { name: 'plan', label: 'Plan', type: 'text', required: true },
    ] as Field[]
    const html = renderToStaticMarkup(
      <BlueprintForm
        action={async () => {}}
        fields={fields}
        values={{}}
        submit="Sign up"
        sections={[
          { title: 'You', fields: ['name'] },
          { title: 'Plan', fields: ['plan'] },
        ]}
        steps
      />,
    )

    expect(html).toContain('name="name"')
    expect(html).toContain('name="plan"')
    expect(html).not.toMatch(/data-step="\d"[^>]*hidden/)
    expect(html).toContain('Sign up')
    expect(html).not.toContain('>Next<')
  })
})
