import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import { renderToString } from 'react-dom/server'
import { z } from 'zod'
import { english } from '../src/admin/messages.js'
import { browserChecks, fieldsOf, parse } from '../src/resource.js'
import type { Field } from '../src/resource.js'
import { Cell } from '../src/shadcn/pages.js'

const posting = (entries: Record<string, string>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(entries)) data.append(name, value)

  return data
}

describe('a color field', () => {
  const schema = z.object({ brand: z.string().optional() })
  const fields = fieldsOf(schema, { brand: { type: 'color' } })

  test('takes what the picker gives, unless the schema says its own', () => {
    expect(fields[0]).toMatchObject({ type: 'color', required: false, pattern: '#[0-9a-fA-F]{6}' })

    const own = z.object({ brand: z.string().regex(/^#[0-9a-f]{3}$/) })

    expect(fieldsOf(own, { brand: { type: 'color' } })[0]!.pattern).toBe('^#[0-9a-f]{3}$')
  })

  test('is one on its own where the schema calls it a color', () => {
    const json = { type: 'object', properties: { brand: { type: 'string', format: 'color' } } }
    const said = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value: unknown) => ({ value }),
        jsonSchema: { input: () => json },
      },
    }

    expect(fieldsOf(said as never)[0]!.type).toBe('color')
  })

  test('left empty is nothing, not black', async () => {
    expect(await parse({ schema, fields }, posting({ brand: '' }), { current: null })).toMatchObject({ ok: true })

    const saved = await parse({ schema, fields }, posting({ brand: '' }), { current: null })

    expect((saved as { values: Record<string, unknown> }).values.brand).toBeUndefined()
    expect(browserChecks(schema, fields, false)?.schema.properties).toHaveProperty('brand')
  })
})

describe('the color control', () => {
  beforeAll(() => {
    GlobalRegistrator.register({ url: 'https://example.test/' })
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  })

  afterAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
    await GlobalRegistrator.unregister()
  })

  test('posts the text, which the swatch follows and fills', async () => {
    const { createRoot } = await import('react-dom/client')
    const { ColorControl } = await import('../src/shadcn/field-color.js')
    const form = document.createElement('form')
    const heard: string[] = []

    document.body.append(form)
    form.addEventListener('input', (event) => heard.push((event.target as HTMLInputElement).name))

    const root = createRoot(form)
    const field = { name: 'brand', label: 'Brand', type: 'color', required: false } as Field

    await act(async () => root.render(<ColorControl id="brand" field={field} value="#ABC" invalid={false} />))

    const swatch = form.querySelector<HTMLInputElement>('[type="color"]')!
    const text = form.querySelector<HTMLInputElement>('[name="brand"]')!
    const type = (input: HTMLInputElement, value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })

    expect(swatch.value).toBe('#aabbcc')
    expect(swatch.getAttribute('aria-label')).toBe('Pick Brand')

    await type(swatch, '#1d4ed8')
    expect(new FormData(form).getAll('brand')).toEqual(['#1d4ed8'])
    expect(heard).toContain('brand')

    await type(text, '#ff0000')
    expect(swatch.value).toBe('#ff0000')

    await act(async () => root.unmount())
    form.remove()
  })
})

describe('prefix and suffix', () => {
  const schema = z.object({ slug: z.string(), weight: z.number(), on: z.boolean() })

  test('are carried by the fields that draw them, and refused on another', () => {
    expect(
      fieldsOf(schema, { slug: { prefix: 'https://', suffix: '.example.com' }, weight: { suffix: 'kg' } }),
    ).toMatchObject([{ prefix: 'https://', suffix: '.example.com' }, { suffix: 'kg' }, {}])
    expect(() => fieldsOf(schema, { on: { suffix: 'x' } })).toThrow(
      'prefix and suffix are for a text, email, tel or number field, and on is a toggle field',
    )
  })

  test('are not saved, and a screen reader hears them', async () => {
    const fields = fieldsOf(schema, { slug: { prefix: 'https://' } })

    expect(await parse({ schema, fields }, posting({ slug: 'shop', weight: '2' }), { current: null })).toMatchObject({
      values: { slug: 'shop', weight: 2 },
    })

    const { FieldList } = await import('../src/shadcn/fields.js')
    const html = renderToString(<FieldList fields={[fields[0]!]} values={{}} error={() => undefined} />)

    expect(html).toContain('id="field-slug-prefix"')
    expect(html).toContain('aria-describedby="field-slug-prefix"')
  })
})

describe('the color and image columns', () => {
  const drawn = (format: 'color' | 'image', value: unknown) =>
    renderToString(<>{Cell({ format, value, messages: english })}</>)

  test('are drawn, and an empty one is nothing', () => {
    expect(drawn('color', '#1d4ed8')).toContain('background-color:#1d4ed8')
    expect(drawn('image', '/a.png')).toContain('src="/a.png"')
    expect(drawn('image', ['/b.png', '/c.png'])).toContain('src="/b.png"')

    for (const value of [null, undefined, '']) {
      expect(drawn('color', value)).toBe('')
      expect(drawn('image', value)).toBe('')
    }
  })
})
