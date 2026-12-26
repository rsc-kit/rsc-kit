// The rows a required list opens with: as many as its .min(), from the start
// or once a condition asks for them.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import * as z from 'zod'
import { fieldsOf, rowsStarted } from '../src/resource'

beforeAll(() => {
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
afterAll(() => GlobalRegistrator.unregister())

const schema = z.object({
  kind: z.string(),
  owners: z
    .array(z.object({ name: z.string(), percent: z.number().default(50) }))
    .min(2)
    .optional(),
})

/** Long enough for a control's code to load. */
const wait = () => act(() => new Promise<void>((done) => setTimeout(done, 20)))

async function opened(values: Record<string, unknown>) {
  const { createRoot } = await import('react-dom/client')
  const { ResourceForm } = await import('../src/shadcn/resource-form.js')
  await Promise.all([import('../src/shadcn/field-blocks.js'), import('../src/shadcn/field-number.js')])
  const host = document.createElement('div')
  const root = createRoot(host)
  const fields = rowsStarted(schema, fieldsOf(schema, { owners: { required: { when: 'kind', is: 'company' } } }))

  document.body.append(host)
  await act(async () =>
    root.render(
      <ResourceForm action={async () => undefined} fields={fields} values={values} submit="Save" cancel="/owners" />,
    ),
  )
  await wait()

  return {
    rows: () => [...host.querySelectorAll<HTMLInputElement>('[name$=".name"]')].map(({ name }) => name),
    percents: () => [...host.querySelectorAll<HTMLInputElement>('[name$=".percent"]')].map(({ value }) => value),
    remove: () => act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Remove"]')!.click()),
    choose: async (kind: string) => {
      await act(async () => {
        const input = host.querySelector<HTMLInputElement>('[name="kind"]')!

        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, kind)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await wait()
    },
    close: async () => {
      await act(async () => root.unmount())
      host.remove()
    },
  }
}

describe('a list asked for under a condition', () => {
  test('opens with its rows, on their defaults, where the condition already holds', async () => {
    const form = await opened({ kind: 'company', owners: [] })

    expect(form.rows()).toEqual(['owners.0.name', 'owners.1.name'])
    expect(form.percents()).toEqual(['50', '50'])
    await form.close()
  })

  test('gets them once it comes to hold, and not back once they are removed', async () => {
    const form = await opened({ kind: 'person' })

    expect(form.rows()).toEqual([])
    await form.choose('company')
    expect(form.rows()).toHaveLength(2)
    await form.remove()
    await form.remove()
    expect(form.rows()).toEqual([])
    await form.close()
  })

  test('keeps the rows a record has', async () => {
    const form = await opened({ kind: 'company', owners: [{ name: 'Ann', percent: 100 }] })

    expect(form.percents()).toEqual(['100'])
    await form.close()
  })
})
