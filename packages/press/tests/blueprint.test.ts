import { beforeEach, describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import * as z from 'zod'
import { ActionValidationError, isActionValidationError } from '@rsc-kit/core/action'
import { saveRecord } from './acting'
import { definePanel } from '../src/admin/panel'
import { submitForm } from './acting'
import { defineBlueprint } from '../src/forms/blueprint'
import type { FormProps } from '../src/forms/theme'
import { memorySource } from '../src/memory'
import { defineResource } from '../src/resource'
import { theme as panelTheme } from './theme'

/**
 * One form, defined once, drawn by a page and by a panel: the page creates
 * with <profile.Form /> and edits with <profile.Form id values />, and the
 * panel's create and edit pages are the same fields with the same saves.
 */
const BlueprintForm = (_props: FormProps) => null
const theme = { BlueprintForm }

const submit = (values: Record<string, string>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(values)) data.set(name, value)

  return data
}

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (isActionValidationError(error) ? error.errors : null),
  )

/** What <blueprint.Form /> hands its theme. */
const drawn = (element: unknown) => (element as ReactElement<FormProps>).props

const schema = z.object({ name: z.string().min(1), email: z.email() })

describe('a blueprint from a schema', () => {
  test('creates without an id, and updates the record with one', async () => {
    const calls: unknown[][] = []

    defineBlueprint({
      name: 'b1',
      form: schema,
      theme,
      handle: (values) => void calls.push(['create', values]),
      update: (values, key) => void calls.push(['update', values, key]),
    })

    await submitForm('b1', null, submit({ name: 'Ada', email: 'ada@example.com' }))
    await submitForm('b1', '7', submit({ name: 'Ada L', email: 'ada@example.com' }))

    expect(calls).toEqual([
      ['create', { name: 'Ada', email: 'ada@example.com' }],
      ['update', { name: 'Ada L', email: 'ada@example.com' }, '7'],
    ])
  })

  test('refuses an update under its fields, as it refuses a create', async () => {
    defineBlueprint({ name: 'b2', form: schema, theme, update: () => {} })

    expect(
      Object.keys((await refusal(submitForm('b2', '7', submit({ name: '', email: 'nope' })))) ?? {}).sort(),
    ).toEqual(['email', 'name'])
  })

  test("draws the record's values, and only its own fields of them", () => {
    const profile = defineBlueprint({ name: 'b3', form: schema, theme, update: () => {} })
    const props = drawn(
      profile.Form({ id: 7, values: { name: 'Ada', email: 'ada@example.com', password_hash: '$2y$...' } }),
    )

    // A record handed over whole would put every column of it in the page.
    expect(props.values).toEqual({ name: 'Ada', email: 'ada@example.com' })
    expect(props.submit).toBe('Save')
    expect(typeof props.action).toBe('function')
  })

  test('keeps its bot trap unless told otherwise', async () => {
    const sent: unknown[] = []
    const open = defineBlueprint({ name: 'b4', form: schema, theme, handle: (values) => void sent.push(values) })
    const closed = defineBlueprint({
      name: 'b5',
      form: schema,
      theme,
      honeypot: false,
      handle: (values) => void sent.push(values),
    })

    expect(drawn(open.Form({})).honeypot).toBe('homepage')
    expect(drawn(closed.Form({})).honeypot).toBeUndefined()

    await submitForm('b4', null, submit({ name: 'Bot', email: 'bot@example.com', homepage: 'x' }))
    await submitForm('b5', null, submit({ name: 'Ada', email: 'ada@example.com', homepage: 'x' }))

    expect(sent).toEqual([{ name: 'Ada', email: 'ada@example.com' }])
  })

  test('a blueprint no page can draw is not reachable by a post', async () => {
    const calls: unknown[] = []

    // A panel's form: no theme, so nothing binds submitForm to it - and a
    // post naming it ran its saves for anyone, past the panel's authorize.
    defineBlueprint({
      name: 'b9',
      form: schema,
      handle: (values) => void calls.push(values),
      update: (values) => void calls.push(values),
    })

    await expect(submitForm('b9', null, submit({ name: 'Ada', email: 'ada@example.com' }))).rejects.toThrow(
      'no form named b9',
    )
    await expect(submitForm('b9', '7', submit({ name: 'Ada', email: 'ada@example.com' }))).rejects.toThrow(
      'no form named b9',
    )
    expect(calls).toEqual([])
  })

  test('says what it is missing when drawn for what it cannot do', () => {
    const createOnly = defineBlueprint({ name: 'b6', form: schema, theme, handle: () => {} })
    const editOnly = defineBlueprint({ name: 'b7', form: schema, theme, update: () => {} })
    const unthemed = defineBlueprint({ name: 'b8', form: schema, handle: () => {} })

    expect(() => createOnly.Form({ id: '1' })).toThrow('has no update')
    expect(() => editOnly.Form({})).toThrow('has no create')
    expect(() => unthemed.Form({})).toThrow('no theme')
  })

  test('is refused without a schema', () => {
    expect(() => defineBlueprint({ name: 'b10' } as never)).toThrow('needs a form schema')
  })
})

describe('a resource with a blueprint', () => {
  const contact = defineBlueprint({ name: 'r1', form: schema })

  test('saves through its source when the blueprint does not save', () => {
    const memory = memorySource<{ id: string; name: string; email: string }, z.infer<typeof schema>>(
      [],
      'id',
      (id, values) => ({ id: String(id), ...values }),
    )

    expect(() =>
      defineResource<{ id: string; name: string; email: string }>()({
        name: 'contacts',
        key: 'id',
        title: 'name',
        source: memory,
        table: () => [],
        form: contact,
      }),
    ).not.toThrow()
  })

  test('is refused when nothing would save it, or fields said twice', () => {
    const memory = memorySource<{ id: string; name: string; email: string }, z.infer<typeof schema>>(
      [],
      'id',
      (id, values) => ({ id: String(id), ...values }),
    )
    const readOnly = { list: memory.list, find: memory.find, delete: memory.delete }

    expect(() =>
      defineResource<{ id: string; name: string; email: string }>()({
        name: 'c2',
        key: 'id',
        title: 'name',
        source: readOnly,
        table: () => [],
        form: contact,
      }),
    ).toThrow('does not both create and update')
    expect(() =>
      defineResource<{ id: string; name: string; email: string }>()({
        name: 'c3',
        key: 'id',
        title: 'name',
        source: memory,
        table: () => [],
        form: contact,
        fields: { name: { label: 'Name' } },
      } as never),
    ).toThrow('said there, not here')
  })
})
