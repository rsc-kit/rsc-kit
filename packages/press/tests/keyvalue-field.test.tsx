import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import { renderToString } from 'react-dom/server'
import { z } from 'zod'
import { fieldsOf, parse } from '../src/resource.js'

const post = (pairs: [string, string][], name = 'metadata', drawn = true) => {
  const form = new FormData()

  if (drawn) form.append(name, '')
  for (const [key, value] of pairs) {
    form.append(`${name}.key`, key)
    form.append(`${name}.value`, value)
  }

  return form
}

const schema = z.object({ metadata: z.record(z.string(), z.string().max(5, 'Too long')).optional() })
const fields = fieldsOf(schema)
const save = (form: FormData) => parse({ schema, fields }, form, { current: null })

describe('a keyvalue field', () => {
  test('is what a record of text is, nullable or not, and no other object', () => {
    const types = fieldsOf(
      z.object({
        one: z.record(z.string(), z.string()),
        two: z.record(z.string(), z.string()).nullable(),
        three: z.record(z.string(), z.number()),
      }),
    ).map(({ name, type, required }) => [name, type, required])

    expect(types).toEqual([
      ['one', 'keyvalue', false],
      ['two', 'keyvalue', false],
      ['three', 'text', true],
    ])
  })

  test('is saved as an object, without its empty rows', async () => {
    const form = post([
      ['plan', 'pro'],
      ['', ''],
      [' region ', ''],
      ['__proto__', 'x'],
    ])
    const saved = await save(form)

    expect(saved.ok).toBe(true)
    expect(Object.entries((saved as { values: { metadata: object } }).values.metadata)).toContainEqual(['plan', 'pro'])
    expect((saved as { values: { metadata: object } }).values.metadata).toMatchObject({ plan: 'pro', region: '' })
  })

  test('emptied it is {}, and not drawn it is left out', async () => {
    expect(await save(post([]))).toMatchObject({ values: { metadata: {} } })

    const left = await save(post([], 'metadata', false))

    expect(left.ok && 'metadata' in left.values).toBe(false)
  })

  test('a value with no name, a name twice and a refused value are said under the field', async () => {
    expect(await save(post([['', 'pro']]))).toMatchObject({ errors: { metadata: ['"pro" needs a name.'] } })
    expect(
      await save(
        post([
          ['plan', 'a'],
          ['plan', 'b'],
        ]),
      ),
    ).toMatchObject({ errors: { metadata: ['"plan" is there twice.'] } })
    expect(await save(post([['plan', 'far too long']]))).toMatchObject({
      errors: { metadata: ['plan: Too long'] },
    })
  })

  test("in a list's row it is the row's own", async () => {
    const lines = z.object({ lines: z.array(z.object({ extra: z.record(z.string(), z.string().max(5, 'Too long')) })) })
    const target = { schema: lines, fields: fieldsOf(lines) }
    const row = (value: string) => {
      const form = post([['size', value]], 'lines.0.extra')

      form.append('lines.0.$type', target.fields[0]!.blocks![0]!.name)

      return form
    }

    expect(await parse(target, row('xl'), { current: null })).toMatchObject({
      values: { lines: [{ extra: { size: 'xl' } }] },
    })
    expect(await parse(target, row('far too long'), { current: null })).toMatchObject({
      errors: { 'lines.0.extra': ['size: Too long'] },
    })
  })
})

describe('its rows', () => {
  beforeAll(() => {
    GlobalRegistrator.register({ url: 'https://example.test/' })
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  })

  afterAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
    await GlobalRegistrator.unregister()
  })

  test('are added and removed, the others keeping what was typed', async () => {
    const { createRoot } = await import('react-dom/client')
    const { PairsField } = await import('../src/shadcn/field-pairs.js')
    const host = document.createElement('form')
    document.body.append(host)
    const root = createRoot(host)

    await act(async () =>
      root.render(<PairsField field={fields[0]!} value={{ plan: 'pro', seats: 5 }} error={undefined} />),
    )

    const read = () => new FormData(host).getAll('metadata.value')
    const button = (name: string) => [...host.querySelectorAll('button')].filter((one) => one.outerHTML.includes(name))

    expect(read()).toEqual(['pro', '5'])

    await act(async () => button('Add metadata')[0]!.click())
    const typed = host.querySelectorAll<HTMLInputElement>('[name="metadata.value"]')[2]!
    typed.value = 'typed'
    await act(async () => button('aria-label="Remove"')[0]!.click())

    expect(read()).toEqual(['5', 'typed'])
    await act(async () => root.unmount())
  })
})

test('with no JavaScript its rows are in the HTML', async () => {
  const { PairsField } = await import('../src/shadcn/field-pairs.js')

  expect(renderToString(<PairsField field={fields[0]!} value={{ plan: 'pro' }} error={undefined} />)).toContain(
    'value="pro"',
  )
})
