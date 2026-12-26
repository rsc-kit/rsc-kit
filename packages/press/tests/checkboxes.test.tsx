// Several choices with every one in sight, under headings: what the field is
// read as, what its boxes post, and what the save refuses.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import * as z from 'zod'
import { groupsOf } from '../src/options'
import { fieldsOf, parse } from '../src/resource'
import type { Field, FieldOverride } from '../src/resource'

const options = [
  { value: 'orders:read', label: 'Read orders', group: 'Orders' },
  { value: 'orders:write', label: 'Write orders', group: 'Orders', description: 'Create and cancel orders.' },
  { value: 'files:read', label: 'Read files', group: 'Files' },
]
const schema = z.object({ scopes: z.array(z.enum(['orders:read', 'orders:write', 'files:read'])).min(1) })
const scopes = (more: Partial<FieldOverride> = {}): Field =>
  fieldsOf(schema, { scopes: { type: 'checkboxes', options, ...more } as FieldOverride })[0]!

describe('a checkboxes field', () => {
  test('is an array of an enum drawn as boxes, required as the schema says', () => {
    expect(scopes()).toMatchObject({ type: 'checkboxes', multiple: true, required: true, options })
  })

  test('takes a relation, its picks numbers when the schema says so', () => {
    const [field] = fieldsOf(z.object({ categoryIds: z.array(z.number().int()) }), {
      categoryIds: { type: 'checkboxes', relation: 'categories' },
    })

    expect(field).toMatchObject({ type: 'checkboxes', multiple: true, numeric: true, relation: 'categories' })
  })

  test('with nothing to tick is refused as the resource is defined', () => {
    expect(() => fieldsOf(z.object({ tags: z.array(z.string()) }), { tags: { type: 'checkboxes' } })).toThrow(
      'the checkboxes field tags needs options',
    )
  })

  test('takes its options from the field, for an array of any text', async () => {
    const some = z.object({ days: z.array(z.string()).min(1) })
    const fields = fieldsOf(some, { days: { type: 'checkboxes', options: ['mon', 'tue'] } })
    const form = new FormData()

    form.append('days', 'mon')
    form.append('days', 'tue')

    expect(fields[0]).toMatchObject({ type: 'checkboxes', multiple: true, required: true })
    expect(await parse({ schema: some, fields }, form, { current: null })).toMatchObject({
      ok: true,
      values: { days: ['mon', 'tue'] },
    })
  })

  test('is saved as every box ticked', async () => {
    const form = new FormData()

    form.append('scopes', 'orders:read')
    form.append('scopes', 'files:read')

    expect(await parse({ schema, fields: [scopes()] }, form, { current: null })).toMatchObject({
      ok: true,
      values: { scopes: ['orders:read', 'files:read'] },
    })
  })

  test('refuses an option that is not offered now, whichever pick it is', async () => {
    const both = z.object({ plan: z.string(), tags: z.array(z.enum(['a', 'b'])) })
    const fields = fieldsOf(both, {
      tags: { options: ['a', { value: 'b', label: 'B', visible: { when: 'plan', is: 'pro' } }] },
    })
    const save = (plan: string) => {
      const form = new FormData()

      form.append('plan', plan)
      form.append('tags', 'a')
      form.append('tags', 'b')

      return parse({ schema: both, fields }, form, { current: null })
    }

    expect(await save('free')).toMatchObject({ errors: { tags: ['Choose one of the options offered.'] } })
    expect(await save('pro')).toMatchObject({ ok: true })
  })

  test('its headings come in the order they first appear, each once', () => {
    const loose = { value: 'x', label: 'X' }

    expect(groupsOf([options[0]!, options[2]!, options[1]!, loose])).toEqual([
      { label: 'Orders', options: [options[0]!, options[1]!] },
      { label: 'Files', options: [options[2]!] },
      { label: null, options: [loose] },
    ])
  })

  describe('drawn', () => {
    beforeAll(async () => {
      GlobalRegistrator.register({ url: 'https://example.test/' })
      Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
      await import('../src/shadcn/field-checkboxes.js')
      await import('../src/shadcn/field-picker.js')
    })

    afterAll(async () => {
      Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
      await GlobalRegistrator.unregister()
    })

    async function drawn(field: Field, value: string[]) {
      const { createRoot } = await import('react-dom/client')
      const { SelectControl } = await import('../src/shadcn/field-select.js')
      const host = document.createElement('form')
      let told = 0

      host.addEventListener('input', () => told++)
      document.body.append(host)

      const root = createRoot(host)
      const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))))

      await act(async () => root.render(<SelectControl id="scopes" field={field} value={value} invalid={false} />))
      await settle()

      const boxes = () => [...host.querySelectorAll<HTMLElement>('[role="checkbox"]')]

      return {
        host,
        boxes,
        states: () => boxes().map((box) => box.getAttribute('aria-checked')),
        posted: () => new FormData(host).getAll('scopes'),
        told: () => told,
        click: async (index: number) => {
          // Its input, which is what a click on the box or its label comes to.
          await act(async () => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[index]!.click())
          await settle()
        },
        close: () => act(async () => root.unmount()).then(() => host.remove()),
      }
    }

    // In order: all, Orders, its two, Files, its one.
    test('a heading is half ticked with some of its own, and ticks the rest', async () => {
      const form = await drawn(scopes(), ['orders:read'])

      expect(form.states()).toEqual(['mixed', 'mixed', 'true', 'false', 'false', 'false'])
      expect(form.posted()).toEqual(['orders:read'])

      await form.click(1)

      expect(form.states()).toEqual(['mixed', 'true', 'true', 'true', 'false', 'false'])
      expect(form.posted()).toEqual(['orders:read', 'orders:write'])
      expect(form.host.textContent).toContain('2 selected')
      expect(form.told()).toBeGreaterThan(0)

      await form.close()
    })

    test('the box over them ticks every one, and again none', async () => {
      const form = await drawn(scopes(), [])

      await form.click(0)
      expect(form.posted()).toEqual(['orders:read', 'orders:write', 'files:read'])
      await form.click(0)
      expect(form.posted()).toEqual([])

      await form.close()
    })

    test('one option alone has no box over it', async () => {
      const form = await drawn({ ...scopes(), options: [{ value: 'card', label: 'Card' }] }, ['card'])

      expect(form.states()).toEqual(['true'])
      expect(form.host.textContent).toBe('Card')

      await form.close()
    })

    test('asks for one only while there is none', async () => {
      const form = await drawn(scopes(), [])
      const refusals = () =>
        [...form.host.querySelectorAll<HTMLInputElement>('input[name="scopes"]')].flatMap(
          (input) => input.validationMessage || [],
        )

      expect(refusals()).toEqual(['Choose at least 1.'])
      await form.click(5)
      expect(refusals()).toEqual([])

      await form.close()
    })

    test('a value no longer offered is not counted or posted', async () => {
      const form = await drawn(scopes(), ['gone', 'files:read'])

      expect(form.posted()).toEqual(['files:read'])
      expect(form.host.textContent).toContain('1 selected')

      await form.close()
    })

    test('a searched select lists its options under their headings', async () => {
      const many = Array.from({ length: 60 }, (_, at) => ({
        value: `z${at}`,
        label: `Zone ${at}`,
        group: at < 30 ? 'Africa' : 'Europe',
      }))
      const form = await drawn({ ...scopes(), type: 'select', multiple: false, options: many } as Field, [])
      const input = form.host.querySelector<HTMLInputElement>('[role="combobox"]')!

      // Opened by typing what every one of them has.
      await act(async () => {
        input.focus()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'zone')
        input.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'zone', inputType: 'insertText' }))
      })
      await act(async () => void (await new Promise((done) => setTimeout(done, 50))))

      expect([...document.querySelectorAll('[data-slot="combobox-label"]')].map((one) => one.textContent)).toEqual([
        'Africa',
        'Europe',
      ])
      expect(document.querySelectorAll('[role="option"]').length).toBe(60)

      await form.close()
    })
  })
})
