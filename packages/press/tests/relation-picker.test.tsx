// The control a relation with many rows is drawn with, in a DOM: what it
// posts, what it asks the server for, and which answer it shows.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import type { ReactNode } from 'react'
import type { ChoicesAsked, Field, FetchChoices, OfferedChoices, Option } from '../src/resource'

const option = (id: number): Option => ({ value: String(id), label: `Customer ${id}` })
const first = [option(1), option(2)]

const fieldOf = (fetchChoices: FetchChoices, more: Partial<Field> = {}): Field =>
  ({
    name: 'customerId',
    label: 'Customer',
    type: 'select',
    required: false,
    relation: 'customers',
    options: first,
    more: true,
    fetchChoices,
    ...more,
  }) as Field

const pause = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))))

describe('a searched relation', () => {
  beforeAll(async () => {
    GlobalRegistrator.register({ url: 'https://example.test/' })
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    // Loaded lazily, so the first control would be looked at before it was drawn.
    await import('../src/shadcn/field-picker.js')
  })

  afterAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
    await GlobalRegistrator.unregister()
  })

  async function drawn(node: ReactNode) {
    const { createRoot } = await import('react-dom/client')
    const host = document.createElement('form')

    document.body.append(host)

    const root = createRoot(host)

    await act(async () => root.render(node))
    await pause(20)

    return {
      host,
      posted: () => new FormData(host).getAll('customerId'),
      input: () => host.querySelector<HTMLInputElement>('[role="combobox"]')!,
      options: () => [...document.querySelectorAll('[role="option"]')].map((one) => one.textContent),
      status: () => document.querySelector('[data-slot="combobox-status"]')?.textContent,
      close: () => act(async () => root.unmount()).then(() => host.remove()),
    }
  }

  const type = (input: HTMLInputElement, text: string) =>
    act(async () => {
      input.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }))
    })

  const control = async (field: Field, value: unknown) => {
    const { SelectControl } = await import('../src/shadcn/field-select.js')

    return drawn(<SelectControl id="c" field={field} value={value} invalid={false} />)
  }

  test('shows and posts what is held, and posts nothing chosen as empty', async () => {
    const held = await control(
      fieldOf(async () => ({ data: { options: [], more: false } })),
      2,
    )

    expect(held.input().value).toBe('Customer 2')
    expect(held.posted()).toEqual(['2'])
    await held.close()
  })

  test('asks once for what is typed, and an answer overtaken is dropped', async () => {
    const asked: ChoicesAsked[] = []
    const answers: ((choices: OfferedChoices) => void)[] = []
    const page = await control(
      fieldOf((query) => {
        asked.push(query as ChoicesAsked)

        return new Promise((done) => answers.push((data) => done({ data })))
      }),
      null,
    )

    await type(page.input(), 'a')
    await type(page.input(), 'ad')
    await pause(300)
    expect(asked).toEqual([{ q: 'ad', values: [], picked: [] }])
    expect(page.status()).toBe('Searching…')

    await type(page.input(), 'ada')
    await pause(300)
    await act(async () => answers[1]!({ options: [option(9)], more: false }))
    await act(async () => answers[0]!({ options: [option(7)], more: false }))
    expect(page.options()).toEqual(['Customer 9'])

    await act(async () => document.querySelector<HTMLElement>('[role="option"]')!.click())
    expect(page.posted()).toEqual(['9'])
    expect(page.input().value).toBe('Customer 9')
    await page.close()
  })

  test('says a search found nothing, or failed', async () => {
    let fails = false
    const page = await control(
      fieldOf(async () => {
        if (fails) throw new Error('down')

        return { data: { options: [], more: false } }
      }),
      null,
    )

    await type(page.input(), 'zz')
    await pause(300)
    expect(page.status()).toBe('Nothing found.')

    fails = true
    await type(page.input(), 'zzz')
    await pause(300)
    expect(page.status()).toBe('That search failed. Try again.')
    await page.close()
  })

  test('asks what a value it cannot name is called', async () => {
    const asked: ChoicesAsked[] = []
    const page = await control(
      fieldOf(async (query) => {
        asked.push(query as ChoicesAsked)

        return { data: { options: [option(180), ...first], more: true } }
      }),
      180,
    )

    expect(asked).toEqual([{ q: '', values: [], picked: ['180'] }])
    expect(page.input().value).toBe('Customer 180')
    expect(page.posted()).toEqual(['180'])
    await page.close()
  })

  test("of an action's row asks for that row's as it opens, keeping what it starts with", async () => {
    const asked: ChoicesAsked[] = []
    const page = await control(
      fieldOf(
        async (query) => {
          asked.push(query as ChoicesAsked)

          return { data: { options: [option(4), option(6)], more: true } }
        },
        { ofRow: true, options: [], more: false },
      ),
      4,
    )

    await pause(20)
    expect(asked).toEqual([{ q: '', values: [], picked: ['4'] }])
    expect(page.input().value).toBe('Customer 4')
    expect(page.posted()).toEqual(['4'])
    await page.close()
  })

  test('of several posts each pick, and lets one go', async () => {
    const page = await control(
      fieldOf(async () => ({ data: { options: [], more: false } }), { multiple: true }),
      [1, 2],
    )

    expect(page.posted()).toEqual(['1', '2'])
    await act(async () => page.host.querySelector<HTMLElement>('[aria-label="Remove Customer 1"]')!.click())
    expect(page.posted()).toEqual(['2'])
    await page.close()
  })

  test('of a long fixed list is searched where it is, asking nobody', async () => {
    const many = Array.from({ length: 60 }, (_, index) => option(index + 1))
    const field = { ...fieldOf(async () => ({})), more: undefined, fetchChoices: undefined } as unknown as Field
    const page = await control({ ...field, options: [...many, { value: 'ci', label: "Côte d'Ivoire" }] }, 60)

    expect(page.input().value).toBe('Customer 60')
    await type(page.input(), 'cote')
    expect(page.options()).toEqual(["Côte d'Ivoire"])
    await act(async () => document.querySelector<HTMLElement>('[role="option"]')!.click())
    expect(page.posted()).toEqual(['ci'])

    await type(page.input(), 'zz')
    expect(page.status()).toStartWith('Nothing found.')
    await page.close()

    const short = await control({ ...field, options: first }, 2)

    expect(short.host.querySelector('input[role="combobox"]')).toBeNull()
    await short.close()
  })

  test('tells the form of a pick, as typing in a field does', async () => {
    const page = await control(
      fieldOf(async () => ({ data: { options: [option(9)], more: false } })),
      null,
    )
    const heard: string[][] = []

    page.host.addEventListener('input', () => heard.push(page.posted() as string[]))
    await type(page.input(), 'nine')
    await pause(300)
    await act(async () => document.querySelector<HTMLElement>('[role="option"]')!.click())

    expect(heard.at(-1)).toEqual(['9'])
    await page.close()
  })
})
