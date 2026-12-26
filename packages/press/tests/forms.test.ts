import { describe, expect, test } from 'bun:test'
import * as z from 'zod'
import { ActionValidationError, isActionValidationError } from '@rsc-kit/core/action'
import { submitForm } from './acting'
import { defineBlueprint } from '../src/forms/blueprint'
import { fieldsOf, parse } from '../src/resource'
import type { FormsTheme } from '../src/forms/theme'

const theme: FormsTheme = { BlueprintForm: () => null }

const submit = (values: Record<string, string>) => {
  const data = new FormData()

  for (const [key, value] of Object.entries(values)) data.set(key, value)

  return data
}

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (isActionValidationError(error) ? error.errors : null),
  )

const schema = z.object({ name: z.string().min(1), email: z.email(), message: z.string().min(10) })

describe("a blueprint's form", () => {
  test('takes its fields from the schema, with overrides', () => {
    const contact = defineBlueprint({
      name: 'f1',
      form: schema,
      fields: { message: { type: 'textarea' } },
      theme,
      handle: () => {},
    })

    expect(contact.fields.map((field) => [field.name, field.type, field.required])).toEqual([
      ['name', 'text', true],
      ['email', 'email', true],
      ['message', 'textarea', true],
    ])
  })

  test('hands what passed the schema to handle', async () => {
    const sent: unknown[] = []

    defineBlueprint({ name: 'f2', form: schema, theme, handle: (values) => void sent.push(values) })

    await submitForm('f2', null, submit({ name: 'Ada', email: 'ada@example.com', message: 'Hello there, friend.' }))

    expect(sent).toEqual([{ name: 'Ada', email: 'ada@example.com', message: 'Hello there, friend.' }])
  })

  test('refuses what does not, under each field, and handles nothing', async () => {
    const sent: unknown[] = []

    defineBlueprint({ name: 'f3', form: schema, theme, handle: (values) => void sent.push(values) })

    const errors = await refusal(submitForm('f3', null, submit({ name: 'Ada', email: 'nope', message: 'short' })))

    expect(Object.keys(errors ?? {}).sort()).toEqual(['email', 'message'])
    expect(sent).toEqual([])
  })

  test('leaves a refusal from handle to reach the form', async () => {
    defineBlueprint({
      name: 'f3b',
      form: schema,
      theme,
      handle: () => {
        throw new ActionValidationError({ email: ['That address is blocked.'] })
      },
    })

    const errors = await refusal(
      submitForm('f3b', null, submit({ name: 'Ada', email: 'ada@example.com', message: 'Hello there, friend.' })),
    )

    expect(errors).toEqual({ email: ['That address is blocked.'] })
  })

  test('drops a submission with its bot trap filled, answering as though it worked', async () => {
    const sent: unknown[] = []

    defineBlueprint({ name: 'f4', form: schema, theme, handle: (values) => void sent.push(values) })

    expect(
      await submitForm(
        'f4',
        null,
        submit({
          name: 'Bot',
          email: 'bot@example.com',
          message: 'Buy my things today.',
          homepage: 'https://spam.example',
        }),
      ),
    ).toBeUndefined()
    expect(sent).toEqual([])
  })

  test("shows a page's own done in place of the blueprint's, and refuses one where it redirects", () => {
    const signup = defineBlueprint({ name: 'f5d', form: schema, theme, handle: () => {}, done: 'On the list.' })
    const done = (element: unknown) => (element as { props: { done?: string } }).props.done

    expect(done(signup.Form({}))).toBe('On the list.')
    expect(done(signup.Form({ done: "You're on the list! We'll tell you when it launches." }))).toBe(
      "You're on the list! We'll tell you when it launches.",
    )

    const redirecting = defineBlueprint({ name: 'f5r', form: schema, theme, handle: () => {}, redirect: '/thanks' })

    expect(done(redirecting.Form({}))).toBeUndefined()
    expect(() => redirecting.Form({ done: 'Thanks' })).toThrow('redirects')
  })

  test('is refused a name that is not a url segment, both done and redirect, and a field its trap would shadow', () => {
    expect(() => defineBlueprint({ name: 'Contact Us', form: schema, theme, handle: () => {} })).toThrow(
      'lowercase letters, digits and dashes',
    )
    expect(() =>
      defineBlueprint({ name: 'f5', form: schema, theme, handle: () => {}, done: 'Thanks', redirect: '/thanks' }),
    ).toThrow('both done and redirect')
    expect(() =>
      defineBlueprint({ name: 'f6', form: z.object({ homepage: z.string() }), theme, handle: () => {} }),
    ).toThrow('bot trap')
  })

  test('that was never defined is not found', async () => {
    await expect(submitForm('nowhere', null, submit({}))).rejects.toThrow('no form named nowhere')
  })
})

describe('options said for a schema that has none', () => {
  const form = z.object({ bank: z.string().min(1), days: z.number().int(), tags: z.array(z.string()).optional() })
  const fields = fieldsOf(form, {
    bank: { options: ['ncb', 'bns'] },
    days: { options: ['30', '60'] },
    tags: { options: ['a', 'b'] },
  })

  test('make the field something to pick from', () => {
    expect(fields.map(({ type, multiple, numeric, required }) => ({ type, multiple, numeric, required }))).toEqual([
      { type: 'select', multiple: undefined, numeric: undefined, required: true },
      { type: 'select', multiple: undefined, numeric: true, required: true },
      { type: 'select', multiple: true, numeric: undefined, required: false },
    ])
  })

  test('are saved as the type the schema says', async () => {
    const data = new FormData()

    data.append('bank', 'bns')
    data.append('days', '60')
    data.append('tags', 'a')
    data.append('tags', 'b')

    expect(await parse({ schema: form, fields }, data, { current: null })).toMatchObject({
      ok: true,
      values: { bank: 'bns', days: 60, tags: ['a', 'b'] },
    })
  })
})

test("a text with .default('') may be left empty, and is saved as an empty text", async () => {
  const form = z.object({ footer: z.string().max(500).default(''), note: z.string().nullable().optional() })
  const fields = fieldsOf(form, {})
  const data = new FormData()

  data.append('footer', '')
  data.append('note', '')

  expect(fields.map((field) => field.required)).toEqual([false, false])
  expect(await parse({ schema: form, fields }, data, { current: { footer: 'Before', note: 'Before' } })).toMatchObject({
    ok: true,
    values: { footer: '', note: null },
  })
})

test('a field left empty is null where the schema takes one, and left out where it does not', async () => {
  const form = z.object({
    note: z.string().nullable(),
    size: z.number().nullable(),
    plan: z.enum(['a', 'b']).nullable().default('a'),
    due: z.iso.date().nullable().optional(),
    source: z.string().optional(),
    token: z.string().nullable().optional(),
    kind: z.string().nullable().optional(),
  })
  const target = {
    schema: form,
    fields: fieldsOf(form, {
      token: { writeOnly: true },
      kind: { visible: { when: 'source', is: 'web' } },
    }),
  }
  const data = new FormData()

  for (const name of Object.keys(form.shape)) data.append(name, '')

  const empty = { note: null, size: null, plan: null, due: null }

  // The write-only one was never shown, and the hidden one is not in the form.
  expect(await parse(target, data, { current: null })).toEqual({ ok: true, values: empty })
  expect(
    await parse(target, data, { current: { note: 'a', size: 2, plan: 'b', due: '2026-01-01', token: 't' } }),
  ).toEqual({
    ok: true,
    values: empty,
  })
})
