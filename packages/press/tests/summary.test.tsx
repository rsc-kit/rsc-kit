// What a form comes to, worked out on the server as it is filled in: for
// whoever may save that form, from values nobody has checked, with nothing
// written.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { FormProps, IndexButtonsProps } from '../src/admin/theme'
import { memorySource } from '../src/memory'
import { defineResource, defineSettings, fieldsOf } from '../src/resource'
import type { Resource } from '../src/resource'
import { formSummary } from './acting'
import { draw, text } from './draw'
import { theme } from './theme'

type Order = { id: number; note: string; paid: boolean; lines: { sku: string; quantity: number }[] }

const seen: { values: Record<string, unknown>; record: Order | null }[] = []

const ordersOf = (extra: Record<string, unknown> = {}) =>
  defineResource<Order>()({
    name: 'orders',
    key: 'id',
    title: 'note',
    source: memorySource<Order, Omit<Order, 'id'>>(
      [
        { id: 1, note: 'Open', paid: false, lines: [{ sku: 'a', quantity: 2 }] },
        { id: 2, note: 'Paid', paid: true, lines: [] },
      ],
      'id',
      (id, values) => ({ id, ...values }),
    ),
    table: (col) => [col.text('note')],
    form: z.object({
      note: z.string(),
      paid: z.boolean(),
      lines: z.array(z.object({ sku: z.string(), quantity: z.number().int() })),
    }),
    can: { update: (_: unknown, order: Order) => !order.paid },
    summary: ({ values, record }: { values: Record<string, unknown>; record: Order | null }) => {
      seen.push({ values, record })

      return `${((values.lines ?? []) as { quantity?: number }[]).reduce((sum, line) => sum + (line.quantity ?? 0), 0)} items`
    },
    ...extra,
  }) as Resource

let count = 0

function shop(resource: Resource) {
  const path = `/summary${count++}`
  const forms: FormProps[] = []
  const buttons: IndexButtonsProps[] = []
  const panel = definePanel({
    theme: {
      ...theme,
      Form: (props: FormProps) => (forms.push(props), null),
      IndexButtons: (props: IndexButtonsProps) => (buttons.push(props), null),
    },
    path,
    resources: [resource],
    authorize: () => true,
  })

  return { path, panel, forms, buttons }
}

const inRequest = <T,>(run: () => Promise<T>) =>
  withRequest(new Request('https://example.test/'), () => withCache(run)) as Promise<T>

const lines = (...quantities: string[]) => {
  const form = new FormData()

  quantities.forEach((quantity, index) => {
    form.set(`lines.${index}.$type`, 'row')
    form.set(`lines.${index}.sku`, 'a')
    form.set(`lines.${index}.quantity`, quantity)
  })

  return form
}

const params = <T extends object>(value: T) => ({
  params: Promise.resolve(value),
  searchParams: Promise.resolve({} as never),
})

describe('a summary', () => {
  test('of a new record is of what the form starts with, then of what is typed', async () => {
    const { path, panel, forms } = shop(ordersOf())

    await inRequest(() => draw(panel.Create(params({ resource: 'orders' }))))

    expect(await inRequest(() => text(forms[0]!.summary!.first))).toBe('0 items')

    seen.length = 0

    expect(await inRequest(() => formSummary(path, 'orders', null, lines('3', '4')))).toBe('7 items')
    expect(seen[0]!.record).toBeNull()
    expect(seen[0]!.values.lines).toEqual([
      { sku: 'a', quantity: 3 },
      { sku: 'a', quantity: 4 },
    ])
  })

  test('is worked out though the form would be refused', async () => {
    const { path } = shop(ordersOf())

    expect(await inRequest(() => formSummary(path, 'orders', null, lines('')))).toBe('0 items')
  })

  test('of a record has the record, and is refused to who may not save it', async () => {
    const { path, panel, forms } = shop(ordersOf())

    await inRequest(() => draw(panel.Edit(params({ resource: 'orders', id: '1' }))))

    expect(await inRequest(() => text(forms[0]!.summary!.first))).toBe('2 items')

    seen.length = 0
    await inRequest(() => formSummary(path, 'orders', '1', lines('5')))

    expect(seen[0]!.record?.note).toBe('Open')
    await expect(inRequest(() => formSummary(path, 'orders', '2', lines('5')))).rejects.toThrow('not allowed to edit')
  })

  test('is refused where nothing may be created, and where there is none', async () => {
    const closed = shop(ordersOf({ can: { create: false } }))
    const plain = shop(ordersOf({ summary: undefined }))

    await expect(inRequest(() => formSummary(closed.path, 'orders', null, lines('1')))).rejects.toThrow('not allowed')
    await expect(inRequest(() => formSummary(plain.path, 'orders', null, lines('1')))).rejects.toThrow('has no summary')
  })

  test('is in the create sheet, with nothing drawn until it is opened', async () => {
    const { panel, buttons } = shop(ordersOf({ quickCreate: true }))

    await inRequest(() => draw(panel.Index(params({ resource: 'orders' }))))

    const summary = buttons.at(-1)!.create!.quick!.summary!

    expect(summary.first).toBeUndefined()
    expect(await inRequest(() => summary.update(lines('6')))).toMatchObject({ data: '6 items' })
  })

  test("is a settings page's too", async () => {
    const settings = defineSettings<{ days: number }>()({
      name: 'terms',
      source: { find: () => ({ days: 30 }), update: () => {} },
      form: z.object({ days: z.number() }),
      summary: ({ values }) => `Due in ${String(values.days)}`,
    })
    const { panel, forms } = shop(settings)

    await inRequest(() => draw(panel.Index(params({ resource: 'terms' }))))

    expect(await inRequest(() => text(forms[0]!.summary!.first))).toBe('Due in 30')
  })

  test('is a function, of a resource with a form', () => {
    expect(() => ordersOf({ summary: 'total' })).toThrow('summary is a function')
    expect(() => ordersOf({ readOnly: true, can: undefined, form: undefined })).toThrow('no form for a summary')
  })
})

describe('the drawn summary', () => {
  beforeAll(() => {
    GlobalRegistrator.register({ url: 'https://example.test/' })
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  })

  afterAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
    await GlobalRegistrator.unregister()
  })

  const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)))

  /** Waits for it, however long a busy machine takes, rather than for a time it is usually done by. */
  const until = async (done: () => boolean) => {
    for (const end = Date.now() + 4000; !done() && Date.now() < end;) await wait(10)

    expect(done()).toBe(true)
  }

  async function mounted(update: (form: FormData) => Promise<{ data?: string }>, first?: string) {
    const { createRoot } = await import('react-dom/client')
    const { ResourceForm } = await import('../src/shadcn/resource-form.js')
    const at = document.body.appendChild(document.createElement('div'))
    const root = createRoot(at)

    await act(async () =>
      root.render(
        <ResourceForm
          action={async () => {}}
          fields={fieldsOf(z.object({ note: z.string() }), {})}
          values={{ note: 'a' }}
          summary={{ update, ...(first === undefined ? {} : { first }) }}
          submit="Save"
          cancel="/"
        />,
      ),
    )
    await wait(20)

    const input = at.querySelector<HTMLInputElement>('input[name=note]')!
    // Several at once are typed with no time between them, on any machine.
    const type = (...values: string[]) =>
      act(async () => {
        for (const value of values) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
      })

    return { shown: () => at.querySelector('[role=status]')!, type, close: () => act(async () => root.unmount()) }
  }

  test('asks once the typing stops, and drops an answer overtaken by a later one', async () => {
    const asked: string[] = []
    let answerSlow = () => {}
    const { shown, type, close } = await mounted(async (form) => {
      const note = String(form.get('note'))

      asked.push(note)
      if (note === 'slow') await new Promise<void>((done) => (answerSlow = done))

      return { data: `of ${note}` }
    }, 'of a')

    await wait(400)
    expect(asked).toEqual([])

    await type('sl', 'slow')
    await until(() => asked.length > 0)
    expect(asked).toEqual(['slow'])
    expect(shown().getAttribute('aria-busy')).toBe('true')
    expect(shown().textContent).toBe('of a')

    await type('next')
    await until(() => shown().textContent === 'of next')
    answerSlow()
    await wait(50)
    expect(asked).toEqual(['slow', 'next'])
    expect(shown().textContent).toBe('of next')
    expect(shown().getAttribute('aria-busy')).toBe('false')
    await close()
  })

  test('asks as it opens where nothing was drawn, and says when it is not up to date', async () => {
    let fails = false
    const { shown, type, close } = await mounted(async (form) =>
      fails ? { serverError: 'no' } : { data: `of ${String(form.get('note'))}` },
    )

    await until(() => shown().textContent === 'of a')

    fails = true
    await type('b')
    await until(() => shown().textContent === 'of aNot up to date. Change something to try again.')

    // Back to what is drawn: it is of the form again.
    await type('a')
    await until(() => shown().textContent === 'of a')
    await close()
  })
})
