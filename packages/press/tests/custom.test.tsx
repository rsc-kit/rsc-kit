// A field the app draws itself - a page editor - whose value is any JSON. What
// is tested: the definition is checked at startup, the value is posted as
// JSON and checked by the schema, a refusal of a part lands on the field, an
// edit that did not post it keeps what is stored, and the form draws the
// app's component with the value in a hidden input.

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { defineResource, parse } from '../src/resource'
import type { CustomFieldProps } from '../src/resource'
import { memorySource } from '../src/memory'
import { CustomField } from '../src/shadcn/field-custom'
import { RecordKey } from '../src/shadcn/record-key'

type Layout = { root: { props: { title: string } }; content: { type: string }[] }
type Page = { id: number; title: string; layout: Layout }

const layout = z.object({
  root: z.object({ props: z.object({ title: z.string().min(1) }) }),
  content: z.array(z.object({ type: z.string() })),
})
const form = z.object({ title: z.string(), layout })

function Editor({ value, onChange, name, disabled, record }: CustomFieldProps<Layout>) {
  return (
    <div
      data-editor={name}
      data-record={String(record)}
      data-disabled={String(disabled)}
      data-title={value?.root.props.title ?? ''}
      onClick={() => onChange(value!)}
    />
  )
}

const stored: Layout = { root: { props: { title: 'Home' } }, content: [{ type: 'Hero' }] }

const pages = (full = false) =>
  defineResource<Page>()({
    name: 'pages',
    key: 'id',
    title: 'title',
    source: memorySource<Page, z.infer<typeof form>>(
      [{ id: 1, title: 'Home', layout: stored }],
      'id',
      (id, values) => ({ id, ...values }),
    ),
    table: (col) => [col.text('title')],
    form,
    fields: { layout: { type: 'custom', component: Editor, ...(full ? { layout: 'full' as const } : {}) } },
  })

const post = (entries: Record<string, string>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(entries)) data.set(name, value)

  return data
}

describe('a custom field', () => {
  test('is the type its override says, with its component and layout', () => {
    const field = pages(true).fields.find((candidate) => candidate.name === 'layout')!

    expect(field.type).toBe('custom')
    expect(field.component).toBe(Editor)
    expect(field.layout).toBe('full')
  })

  test('is refused at startup without a component, and layout is for a custom field only', () => {
    const define = (override: object) =>
      defineResource<Page>()({
        name: 'pages',
        key: 'id',
        title: 'title',
        source: pages().source,
        table: () => [],
        form,
        fields: { layout: override },
      })

    expect(() => define({ type: 'custom' })).toThrow('the custom field layout needs component')
    expect(() => define({ type: 'textarea', layout: 'full' })).toThrow("layout: 'full' is for a custom field")
  })

  test('is posted as JSON and checked by the schema', async () => {
    expect(await parse(pages(), post({ title: 'Home', layout: JSON.stringify(stored) }), { current: null })).toEqual({
      ok: true,
      values: { title: 'Home', layout: stored },
    })
  })

  test("a part the schema refuses is on the field, with the part's path", async () => {
    const parsed = await parse(
      pages(),
      post({ title: 'Home', layout: JSON.stringify({ ...stored, root: { props: { title: '' } } }) }),
      { current: null },
    )

    expect(parsed.ok).toBe(false)
    expect(Object.keys((parsed as { errors: object }).errors)).toEqual(['layout'])
    expect((parsed as { errors: Record<string, string[]> }).errors.layout![0]).toStartWith('root.props.title: ')
  })

  test("text that is not JSON is the schema's to refuse", async () => {
    const parsed = await parse(pages(), post({ title: 'Home', layout: '{not json' }), { current: null })

    expect(Object.keys((parsed as { errors: object }).errors)).toEqual(['layout'])
  })

  test('an edit that did not post it keeps what is stored, and leaves it out of the save', async () => {
    const parsed: unknown = await parse(pages(), post({ title: 'Renamed' }), {
      current: { id: 1, title: 'Home', layout: stored },
    })

    expect(parsed).toEqual({ ok: true, values: { title: 'Renamed' } })
  })

  test('a new record that did not post it is refused, as any required field is', async () => {
    const parsed = await parse(pages(), post({ title: 'New' }), { current: null })

    expect(Object.keys((parsed as { errors: object }).errors)).toEqual(['layout'])
  })

  test('posts a value of a few hundred KB whole', async () => {
    const big: Layout = {
      root: { props: { title: 'Big' } },
      content: Array.from({ length: 20_000 }, (_, index) => ({ type: `Block${index}` })),
    }
    const json = JSON.stringify(big)

    expect(json.length).toBeGreaterThan(300_000)
    expect(await parse(pages(), post({ title: 'Big', layout: json }), { current: null })).toMatchObject({
      ok: true,
      values: { layout: big },
    })
  })
})

describe('the form', () => {
  const field = (full = false) => pages(full).fields.find((candidate) => candidate.name === 'layout')!
  const draw = (full = false, value: unknown = stored, error?: string, empty = false) =>
    renderToStaticMarkup(
      <form>
        <CustomField id="field-layout" field={field(full)} value={empty ? undefined : value} error={error} />
      </form>,
    )

  test("draws the app's component with the value, and the value in a hidden input, as the server sends it", () => {
    const html = draw()

    expect(html).toContain('data-editor="layout"')
    expect(html).toContain('data-title="Home"')
    expect(html).toContain('data-disabled="false"')
    expect(html).toContain(`name="layout" value="${JSON.stringify(stored).replaceAll('"', '&quot;')}"`)
  })

  test("is handed the record's key inside a resource's form, and null outside one", () => {
    const inside = renderToStaticMarkup(
      <RecordKey value="42">
        <form>
          <CustomField id="field-layout" field={field()} value={stored} error={undefined} />
        </form>
      </RecordKey>,
    )

    expect(inside).toContain('data-record="42"')
    expect(draw()).toContain('data-record="null"')
  })

  test('posts nothing on a new record, and shows a refusal', () => {
    const html = draw(false, undefined, 'root.props.title: Required', true)

    expect(html).toContain('name="layout" value=""')
    expect(html).toContain('root.props.title: Required')
  })

  test('full: a button opens it, and the editor is not drawn until it does', () => {
    const html = draw(true)

    expect(html).toContain('Open Layout')
    expect(html).not.toContain('data-editor')
    expect(html).toContain('name="layout"')
  })
})
