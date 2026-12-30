// What a server-mode table asks for, when one thing is done before the last
// has landed: typing, a filter, a header and the pager each visit a url, and
// none may be lost to another.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import type { ComponentProps } from 'react'
import type { ListTable } from '../src/shadcn/pages.js'

beforeAll(() => {
  GlobalRegistrator.register({ url: 'http://localhost/admin/orders' })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
afterAll(() => GlobalRegistrator.unregister())

type Visit = { url: string; replace?: boolean; preserveScroll?: boolean; land: () => void }

let visits: Visit[] = []
let close: () => Promise<void> = async () => {}

beforeEach(() => {
  visits = []
  // Held open until the test lands it, as a slow server would.
  ;(window as any).__rsc_navigate = (url: string, opts: object) =>
    new Promise<void>((land) => visits.push({ url, ...opts, land }))
})

// Every open visit of the page's is in one lane: one left open would hold the next test's.
afterEach(async () => {
  await act(async () => visits.forEach((visit) => visit.land()))
  await close()
})

const wait = (ms = 20) => act(() => new Promise<void>((done) => setTimeout(done, ms)))
const asked = () => visits.map(({ url }) => url.replace('/admin/orders', ''))

type Props = Partial<ComponentProps<typeof ListTable>>

async function table(props: Props = {}) {
  const { createRoot } = await import('react-dom/client')
  const { ListTable } = await import('../src/shadcn/index.js')
  await import('../src/shadcn/table-filter.js')

  const host = document.createElement('div')
  const root = createRoot(host)
  const draw = (more: Props = {}) =>
    act(async () =>
      root.render(
        <ListTable
          mode="server"
          href="/admin/orders"
          noun={{ one: 'order', many: 'orders' }}
          columns={['number', 'status'].map((key) => ({
            key,
            label: key,
            sortable: true,
            searchable: true,
            visible: true,
          }))}
          rows={[{ id: '1', cells: { number: 'A1', status: 'paid' }, values: { number: 'A1', status: 'paid' } }]}
          total={60}
          perPage={20}
          filters={[{ key: 'day', label: 'Day', type: 'dateRange' } as never]}
          {...props}
          {...more}
        />,
      ),
    )

  document.body.append(host)
  await draw()
  await wait()
  close = async () => {
    await act(async () => root.unmount())
    host.remove()
  }

  const fill = (input: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
  const link = (label: string) =>
    [...host.querySelectorAll('a')].find((a) => a.textContent === label || a.getAttribute('aria-label') === label)

  return {
    draw,
    link,
    type: (value: string) => fill(host.querySelector<HTMLInputElement>('[name="q"]')!, value),
    from: (day: string) => fill(host.querySelector<HTMLInputElement>('[type="date"]')!, day),
    enter: () =>
      act(async () => {
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      }),
    click: (label: string, init: MouseEventInit = {}) =>
      act(async () => {
        // Kept from the browser, which has no page to go to here.
        const stay = (event: Event) => event.preventDefault()
        window.addEventListener('click', stay)
        link(label)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }))
        window.removeEventListener('click', stay)
      }),
    land: () => act(async () => visits.at(-1)!.land()),
    sorted: () => host.querySelector('[aria-sort]')?.getAttribute('aria-sort'),
  }
}

describe('a table whose state is the url', () => {
  test('typing searches once, after a pause', async () => {
    const list = await table()

    await list.type('a')
    await list.type('ab')
    expect(asked()).toEqual([])

    await wait(350)
    expect(asked()).toEqual(['?q=ab'])
  })

  test('a filter chosen before the search went out takes the search with it, and is not dropped by it', async () => {
    const list = await table()

    await list.type('ab')
    await list.from('2026-01-02')
    await wait(350)

    expect(asked()).toEqual(['?q=ab&day=2026-01-02..'])
  })

  test('a sort before the search went out is kept too', async () => {
    const list = await table()

    await list.type('ab')
    await list.click('number')
    await wait(350)

    expect(asked()).toEqual(['?q=ab&sort=number'])
  })

  test('a filter chosen while a sort is loading keeps the sort, and the header shows it', async () => {
    const list = await table()

    await list.click('number')
    expect(list.sorted()).toBe('ascending')

    await list.from('2026-01-02')
    expect(asked()).toEqual(['?sort=number', '?sort=number&day=2026-01-02..'])
  })

  test('a header clicked twice sorts the other way, without waiting for the first', async () => {
    const list = await table()

    await list.click('number')
    await list.click('number')

    expect(asked()).toEqual(['?sort=number', '?sort=number&dir=desc'])
  })

  test('a sort that never landed is not the sort: the url says which is', async () => {
    const list = await table({ query: { q: '', sort: 'status', dir: 'desc', page: 1, filters: {} } })

    await list.click('number')
    await list.land()
    expect(list.sorted()).toBe('descending')

    await list.from('2026-01-02')
    expect(asked().at(-1)).toBe('?sort=status&dir=desc&day=2026-01-02..')
  })

  test('Enter searches at once, and once', async () => {
    const list = await table()

    await list.type('ab')
    await list.enter()
    await list.enter()
    await wait(350)

    expect(asked()).toEqual(['?q=ab'])
  })

  test('stays where the page is scrolled to, and in its history entry', async () => {
    const list = await table()

    await list.click('Next page')

    expect(visits[0]).toMatchObject({ url: '/admin/orders?page=2', replace: true, preserveScroll: true })
  })

  test.each([
    ['numbered', {}, '?q=ab&page=2'],
    ['by cursor', { total: null, cursors: { prev: null, next: '/admin/orders?cursor=c2' } }, '?cursor=c2'],
  ])('the pager, %s, waits for the list it would page', async (_, props, second) => {
    const list = await table(props as Props)

    // From the first keystroke: the pages are of the list being left.
    await list.type('ab')
    expect(list.link('Next page')!.getAttribute('aria-disabled')).toBe('true')
    await list.click('Next page')
    expect(asked()).toEqual([])

    await wait(350)
    await list.click('Next page')
    expect(asked()).toEqual(['?q=ab'])

    await list.land()
    expect(list.link('Next page')!.hasAttribute('aria-disabled')).toBe(false)
    await list.click('Next page')
    expect(asked().at(-1)).toBe(second)
  })

  test('a click meant for a new tab is the browser’s', async () => {
    const list = await table()

    await list.click('number', { metaKey: true })
    await list.click('Next page', { ctrlKey: true })

    expect(asked()).toEqual([])
  })
})

test('the table is drawn by any page: a list, its columns and how many to a page', async () => {
  const list = await table({ mode: 'client', filters: undefined as never, total: undefined as never })

  await list.type('nothing like it')
  await wait(350)

  expect(asked()).toEqual([])
  expect(document.body.textContent).toContain('No orders')
})
