import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import { renderToString } from 'react-dom/server'
import { z } from 'zod'
import { fieldsOf, parse } from '../src/resource.js'

const post = (entries: [string, string][]) => {
  const form = new FormData()

  for (const [name, value] of entries) form.append(name, value)

  return form
}
const lines = (...all: string[]) => post(['', ...all].map((line) => ['tags', line]))
const schema = z.object({ tags: z.array(z.string().max(5, 'Too long')).max(2, 'Two at most').optional() })
const fields = fieldsOf(schema)
const save = (form: FormData) => parse({ schema, fields }, form, { current: null })

describe('a lines field', () => {
  test('is what an array of text is, required where the schema wants one, and not an enum or numbers', () => {
    const all = fieldsOf(
      z.object({
        one: z.array(z.string().max(80)),
        two: z.array(z.string()).min(1).nullable(),
        three: z.array(z.enum(['a', 'b'])),
        four: z.array(z.string()),
      }),
      { four: { type: 'custom', component: () => null } },
    )

    expect(all.map(({ name, type, required }) => [name, type, required])).toEqual([
      ['one', 'lines', false],
      ['two', 'lines', true],
      ['three', 'select', false],
      ['four', 'custom', true],
    ])
    expect(all[0]!.maxLength).toBe(80)
  })

  test('is saved as the array in order, without the ones left empty', async () => {
    expect(await save(lines('b', ' ', ' a '))).toMatchObject({ values: { tags: ['b', 'a'] } })
    expect(await save(lines())).toMatchObject({ values: { tags: [] } })

    const left = await save(new FormData())

    expect(left.ok && 'tags' in left.values).toBe(false)
  })

  test('a refused text is quoted under the field, in a row too', async () => {
    expect(await save(lines('', 'far too long'))).toMatchObject({ errors: { tags: ['"far too long": Too long'] } })
    expect(await save(lines('a', 'b', 'c'))).toMatchObject({ errors: { tags: ['Two at most'] } })

    const rows = z.object({ rows: z.array(schema) })

    expect(
      await parse(
        { schema: rows, fields: fieldsOf(rows) },
        post([
          ['rows.0.$type', 'row'],
          ['rows.0.tags', 'far too long'],
        ]),
        { current: null },
      ),
    ).toMatchObject({ errors: { 'rows.0.tags': ['"far too long": Too long'] } })
  })

  test('with no JavaScript its texts are in the HTML', async () => {
    const { LinesField } = await import('../src/shadcn/field-lines.js')

    expect(renderToString(<LinesField field={fields[0]!} value={['new']} error={undefined} />)).toContain('value="new"')
  })
})

describe('its inputs', () => {
  beforeAll(() => {
    GlobalRegistrator.register({ url: 'https://example.test/' })
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  })

  afterAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
    await GlobalRegistrator.unregister()
  })

  test('are one, empty, where the field must be filled in and nothing is there yet', async () => {
    const { LinesField } = await import('../src/shadcn/field-lines.js')
    const inputs = (required: boolean, value: string[]) =>
      renderToString(<LinesField field={{ ...fields[0]!, required }} value={value} error={undefined} />).split(
        'data-slot="input"',
      ).length - 1

    expect([inputs(true, []), inputs(true, ['a', 'b']), inputs(false, [])]).toEqual([1, 2, 0])
  })

  test('open with one when a condition comes to ask for it, and none once it is taken away', async () => {
    const { createRoot } = await import('react-dom/client')
    const { LinesField } = await import('../src/shadcn/field-lines.js')
    const host = document.createElement('form')
    const root = createRoot(host)
    const draw = (required: boolean) =>
      act(async () => root.render(<LinesField field={{ ...fields[0]!, required }} value={[]} error={undefined} />))
    const lines = () => host.querySelectorAll('[data-slot="input"]').length

    await draw(false)
    expect(lines()).toBe(0)
    await draw(true)
    expect(lines()).toBe(1)
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Remove"]')!.click())
    await draw(true)
    expect(lines()).toBe(0)
    await act(async () => root.unmount())
  })

  test('are added and removed, the others keeping what was typed', async () => {
    const { createRoot } = await import('react-dom/client')
    const { LinesField } = await import('../src/shadcn/field-lines.js')
    const host = document.createElement('form')
    document.body.append(host)
    const root = createRoot(host)

    await act(async () => root.render(<LinesField field={fields[0]!} value={['a', 'b']} error={undefined} />))

    const button = (name: string) => [...host.querySelectorAll('button')].find((one) => one.outerHTML.includes(name))!

    await act(async () => button('Add').click())
    host.querySelectorAll<HTMLInputElement>('[name="tags"]')[3]!.value = 'typed'
    await act(async () => button('aria-label="Remove"').click())

    expect(new FormData(host).getAll('tags')).toEqual(['', 'b', 'typed'])
    await act(async () => root.unmount())
  })
})
