// What a form checks before it is sent: the schema in the browser, a
// precognitive list with the server as fields are left, and a form in steps
// whose Next leaves the server to the submit.

import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { draw } from './draw'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { english } from '../src/admin/messages'
import { definePanel } from '../src/admin/panel'
import type { FormProps } from '../src/admin/theme'
import { defineBlueprint } from '../src/forms/blueprint'
import type { FormProps as BlueprintProps, FormsTheme } from '../src/forms/theme'
import { memorySource } from '../src/memory'
import { browserChecks, defineResource, fieldsOf, parse } from '../src/resource'
import type { Field } from '../src/resource'
import { browserCheck } from '../src/shadcn/browser-check'
import { theme } from './theme'

type Member = { id: number; name: string; email: string; plan: string; age?: number | null }

const memberForm = z.object({
  name: z.string().min(2),
  email: z.email(),
  plan: z.enum(['free', 'pro']),
  age: z.number().int().min(18).nullable().optional(),
})
const sections = [
  { title: 'You', fields: ['name', 'email'] },
  { title: 'Plan', fields: ['plan', 'age'] },
]

let panels = 0

function club(options: Record<string, unknown>) {
  const path = `/fc-${++panels}`
  const members = defineResource<Member>()({
    name: 'members',
    key: 'id',
    title: 'name',
    source: memorySource<Member, z.infer<typeof memberForm>>([], 'id', (id, values) => ({ id, ...values }) as Member),
    table: (col) => [col.text('name')],
    form: memberForm,
    sections,
    ...options,
  })
  const drawn: { form?: FormProps } = {}
  const panel = definePanel({
    theme: { ...theme, Form: (props) => ((drawn.form = props), null) },
    path,
    resources: [members],
  })

  return { path, panel, drawn, members }
}

const visit = <T,>(url: string, run: () => Promise<T>) =>
  withRequest(new Request(`http://panel.test${url}`), () => withCache(run))

async function drawnPage(page: unknown, url: string) {
  await visit(url, () => draw(page))
}

const create = (path: string, panel: ReturnType<typeof club>['panel']) =>
  drawnPage(
    panel.Create({
      params: Promise.resolve({ resource: 'members' }),
      searchParams: Promise.resolve(undefined as never),
    }) as never,
    `${path}/members/new`,
  )

const posted = (values: Record<string, string | string[]>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(values)) for (const one of [value].flat()) data.append(name, one)

  return data
}

describe('a resource', () => {
  test('hands its form the precognitive fields, on create and edit', async () => {
    const { path, panel, drawn, members } = club({ precognitive: ['email'] })

    await create(path, panel)
    expect(drawn.form!.precognitive).toEqual(['email'])

    await members.source.create({ name: 'Ada', email: 'ada@example.com', plan: 'pro' }, { tenant: null })
    await drawnPage(
      panel.Edit({
        params: Promise.resolve({ resource: 'members', id: '1' }),
        searchParams: Promise.resolve(undefined as never),
      }) as never,
      `${path}/members/1`,
    )
    expect(drawn.form!.precognitive).toEqual(['email'])
  })

  test('checks with the server only when sent, unless it says', async () => {
    const { path, panel, drawn } = club({})

    await create(path, panel)
    expect(drawn.form!.precognitive).toBeUndefined()
  })

  test('is refused a precognitive field the form lacks, or a precognitive that is not a list of names', () => {
    expect(() => club({ precognitive: ['nope'] })).toThrow('precognitive names nope, which the form does not have')
    expect(() => club({ precognitive: 'email' })).toThrow('precognitive is true, false or a list of field names')
  })

  test('takes steps that leave the server to the submit', async () => {
    const { path, panel, drawn } = club({ steps: { server: false } })

    await create(path, panel)
    expect(drawn.form!.steps).toEqual({ server: false })
    expect(() => club({ steps: { check: false } })).toThrow('steps is true, false or { server: false }')
  })

  test("hands its form the schema's checks, required left to the browser and the server", async () => {
    const { path, panel, drawn } = club({})

    await create(path, panel)

    const schema = drawn.form!.checks!.schema

    expect(Object.keys(schema.properties).sort()).toEqual(['age', 'email', 'name', 'plan'])
    expect(schema).not.toHaveProperty('required')
    expect(drawn.form!.checks!.editing).toBe(false)
  })
})

describe('a blueprint', () => {
  const form = z.object({ name: z.string().min(2), email: z.email(), plan: z.string().min(1) })
  const drawn: { props?: BlueprintProps } = {}
  const capture: FormsTheme = { BlueprintForm: (props) => ((drawn.props = props), null) }

  test('hands its form the precognitive fields, steps without the server, and the checks', () => {
    const signup = defineBlueprint({
      name: 'fc-signup',
      form,
      theme: capture,
      sections: [
        { title: 'You', fields: ['name', 'email'] },
        { title: 'Plan', fields: ['plan'] },
      ],
      steps: { server: false },
      precognitive: ['email'],
      handle: () => {},
    })

    renderToStaticMarkup(<signup.Form />)
    expect(drawn.props).toMatchObject({ steps: { server: false }, precognitive: ['email'] })
    expect(Object.keys(drawn.props!.checks!.schema.properties).sort()).toEqual(['email', 'name', 'plan'])
  })

  test('is refused a precognitive field the form lacks', () => {
    expect(() =>
      defineBlueprint({ name: 'fc-bad', form, theme: capture, precognitive: ['nope'], handle: () => {} }),
    ).toThrow('precognitive names nope')
  })

  test('gives a resource drawing it its precognitive fields', () => {
    const blueprint = defineBlueprint({
      name: 'fc-panel',
      form,
      precognitive: true,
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

    expect(resource.precognitive).toBe(true)
  })
})

describe('the browser checks', () => {
  const field = (name: string, type: Field['type'], extra: Partial<Field> = {}) =>
    ({ name, label: name, type, required: false, ...extra }) as Field

  test('keep the fields the browser reads as the save does, and drop the rest', () => {
    const schema = z.object({
      title: z.string().max(5),
      cover: z.string(),
      body: z.array(z.object({ text: z.string() })),
      price: z.number().nullable(),
    })
    const checks = browserChecks(
      schema,
      [field('title', 'text'), field('cover', 'image'), field('body', 'blocks'), field('price', 'number')],
      false,
    )!

    expect(Object.keys(checks.schema.properties).sort()).toEqual(['price', 'title'])
    // Null is never sent for an empty field - it is left out - so it is not a branch to fail.
    expect(JSON.stringify(checks.schema.properties.price)).not.toContain('null')
  })

  test('leave a field drawn as another type than its schema to the server', () => {
    const schema = z.object({ code: z.coerce.number(), title: z.string() })
    const checks = browserChecks(schema, [field('code', 'text'), field('title', 'text')], false)!

    expect(Object.keys(checks.schema.properties)).toEqual(['title'])
  })

  test('are nothing for a form with nothing to check, or a schema that cannot describe itself', () => {
    expect(browserChecks(z.object({ cover: z.string() }), [field('cover', 'file')], false)).toBeUndefined()

    const opaque = { '~standard': { version: 1, vendor: 'x', validate: (value: unknown) => ({ value }) } }

    expect(browserChecks(opaque as never, [field('title', 'text')], false)).toBeUndefined()
  })

  const fields = [
    field('name', 'text'),
    field('email', 'email'),
    field('plan', 'select', {
      options: [
        { value: 'free', label: 'Free' },
        { value: 'pro', label: 'Pro' },
      ],
    } as never),
    field('age', 'number'),
  ]
  const check = (values: Record<string, string>) => {
    const checks = browserChecks(memberForm, fields, false)!

    return browserCheck(checks, () => posted(values), fields, english)['~standard'].validate({}) as Promise<{
      issues?: { message: string; path: PropertyKey[] }[]
    }>
  }

  test("refuse what the schema refuses, under the field and in the panel's words", async () => {
    const { issues } = await check({ name: 'A', email: 'nope', plan: 'gold', age: '12' })

    expect(Object.fromEntries(issues!.map((issue) => [issue.path.join('.'), issue.message]))).toEqual({
      name: 'Use at least 2 characters.',
      email: 'Enter a valid email address.',
      plan: 'Choose one of the options.',
      age: 'Must be 18 or more.',
    })
  })

  test("say a field's own words for a pattern it refuses, in a row too", async () => {
    const trn = z.string().regex(/^\d{9}$/, 'Never seen in a browser.')
    const said = { patternMessage: 'Nine digits, like 123456789.' }
    const schema = z.object({ trn, ids: z.array(z.object({ value: trn })) })
    const drawn = fieldsOf(schema, { trn: said, ids: { fields: { value: said } } })
    const { issues } = (await browserCheck(
      browserChecks(schema, drawn, false)!,
      () => posted({ trn: '12', 'ids.0.$type': 'row', 'ids.0.value': '34' }),
      drawn,
      english,
    )['~standard'].validate({})) as { issues: { message: string; path: PropertyKey[] }[] }

    expect(issues).toEqual([
      { message: said.patternMessage, path: ['trn'] },
      { message: said.patternMessage, path: ['ids', 0, 'value'] },
    ])
  })

  test('pass what the schema passes, and an empty field the server may still require', async () => {
    expect((await check({ name: 'Ada', email: 'ada@example.com', plan: 'pro', age: '30' })).issues).toBeUndefined()
    expect((await check({ name: '', email: '', plan: '', age: '' })).issues).toBeUndefined()
  })

  test('pass rather than hold a form when reading it fails', async () => {
    const checks = browserChecks(memberForm, fields, false)!
    const failing = browserCheck(
      checks,
      () => {
        throw new Error('gone')
      },
      fields,
      english,
    )

    expect(((await failing['~standard'].validate({})) as { issues?: unknown }).issues).toBeUndefined()
  })
  describe("a list's rows", () => {
    const order = z.object({
      title: z.string().min(2),
      tags: z.array(z.enum(['new', 'sale'])).max(1),
      lines: z
        .array(
          z.object({
            sku: z.string().regex(/^[A-Z]{3}$/),
            quantity: z.number().int().min(1),
            gift: z.boolean(),
            note: z.string(),
          }),
        )
        .min(1)
        .max(2),
    })
    const fields = fieldsOf(order, { lines: { fields: { note: { type: 'textarea' } } } })
    const form = {
      title: 'Order',
      'lines.0.$type': 'row',
      'lines.0.sku': 'ABC',
      'lines.0.quantity': '2',
      'lines.0.note': 'ok',
      'lines.1.$type': 'row',
      'lines.1.sku': 'abc',
      'lines.1.quantity': '0',
      'lines.1.note': '',
    }
    const run = async (values: Record<string, string | string[]>) => {
      const { issues } = (await browserCheck(
        browserChecks(order, fields, false)!,
        () => posted(values),
        fields,
        english,
      )['~standard'].validate({})) as { issues?: { message: string; path: PropertyKey[] }[] }

      return Object.fromEntries((issues ?? []).map((issue) => [issue.path.join('.'), issue.message]))
    }

    test('are sent as the row fields the browser can check, without required', () => {
      const lines = browserChecks(order, fields, false)!.schema.properties.lines as {
        maxItems?: number
        items: { properties: Record<string, unknown>; required?: unknown }
      }

      expect(lines.maxItems).toBe(2)
      expect(Object.keys(lines.items.properties).sort()).toEqual(['gift', 'note', 'quantity', 'sku'])
      expect(lines.items.required).toBeUndefined()
    })

    test('are refused under the row field, keyed as the server keys it', async () => {
      const browser = await run(form)

      expect(browser).toEqual({
        'lines.1.sku': 'This value is not valid.',
        'lines.1.quantity': 'Must be 1 or more.',
      })

      const server = await parse({ schema: order, fields }, posted(form), { current: null })

      expect(server.ok).toBe(false)
      for (const key of Object.keys(browser)) expect(Object.keys((server as { errors: object }).errors)).toContain(key)
    })

    test("check the list's count and a several-pick select's under the field itself", async () => {
      const three = {
        ...form,
        'lines.1.sku': 'DEF',
        'lines.1.quantity': '1',
        'lines.2.$type': 'row',
        'lines.2.sku': 'GHI',
        'lines.2.quantity': '1',
        tags: ['new', 'sale'],
      }

      expect(await run(three)).toEqual({
        lines: 'Add at most 2.',
        tags: 'Choose at most 1.',
      })
    })

    test('refuse an empty list its .min() needs filled, as the server does', async () => {
      const empty = { title: 'Order', tags: [] as string[] }

      expect(await run(empty)).toEqual({ lines: 'Add at least 1.' })

      const server = await parse({ schema: order, fields }, posted(empty), { current: null })

      expect(Object.keys((server as { errors: object }).errors)).toContain('lines')
    })

    test('leave an empty list alone when nothing asks for a row, and an empty several-pick select', async () => {
      const loose = z.object({ lines: z.array(z.object({ sku: z.string() })), tags: z.array(z.enum(['a', 'b'])) })
      const looseFields = fieldsOf(loose, {})
      const { issues } = (await browserCheck(
        browserChecks(loose, looseFields, false)!,
        () => posted({ tags: [] }),
        looseFields,
        english,
      )['~standard'].validate({})) as { issues?: unknown }

      expect(issues).toBeUndefined()
    })

    test('pass rows the schema passes, and an empty row field the server may still require', async () => {
      expect(await run({ ...form, 'lines.1.sku': 'DEF', 'lines.1.quantity': '3' })).toEqual({})
      expect(await run({ title: 'Order', 'lines.0.$type': 'row', 'lines.0.sku': '', 'lines.0.quantity': '' })).toEqual(
        {},
      )
    })
  })
})
