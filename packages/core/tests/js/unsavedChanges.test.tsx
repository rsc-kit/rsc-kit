// Asking before what was typed is lost. What is tested: a link is stopped
// only while something is unsaved and goes on once agreed to, a closed tab is
// the browser's to ask about, a save ends it, a page gone back to is still
// unsaved, and a way out that is not a link can ask too.

import { registerDom } from './dom'

registerDom()

import { act, Activity } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import Form from '../../src/js/Form'
import Link from '../../src/js/Link'
import { askToLeave, UnsavedChanges, type LeaveRequest } from '../../src/js/UnsavedChanges'

const went: string[] = []
const asked: string[] = []
let answer = false
let root: Root
let host: HTMLElement

beforeEach(() => {
  went.length = 0
  asked.length = 0
  answer = false
  window.history.replaceState(null, '', '/')
  window.confirm = (message?: string) => (asked.push(message ?? ''), answer)
  ;(window as any).__rsc_navigate = async (href: string) => void went.push(href)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const render = (node: React.ReactNode) => act(async () => root.render(node))

const type = (value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>('input[name="title"]')!

    input.value = value
    input.dispatchEvent(new window.Event('input', { bubbles: true }) as never)
  })

const click = (selector: string, init: MouseEventInit = {}) =>
  act(async () => {
    host.querySelector(selector)!.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...(init as object) }) as never)
  })

const submit = () =>
  act(async () => {
    host.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }) as never)
    await new Promise((resolve) => setTimeout(resolve, 10))
  })

/** Whether the browser would ask. */
const closing = () => {
  const event = new window.Event('beforeunload', { cancelable: true })

  window.dispatchEvent(event as never)

  return event.defaultPrevented
}

const page = (action: (form: FormData) => Promise<unknown> = async () => ({}), guard = <UnsavedChanges message="Leave?" />) => (
  <>
    <Form action={action}>
      <input name="title" defaultValue="Lamp" />
      {guard}
    </Form>
    <Link href={'/next' as never}>next</Link>
  </>
)

describe('<UnsavedChanges />', () => {
  test('asks nothing until something differs, and nothing once it matches again', async () => {
    await render(page())
    expect(closing()).toBe(false)

    await click('a')
    expect({ asked, went }).toEqual({ asked: [], went: ['/next'] })

    await type('Lamps')
    expect(closing()).toBe(true)

    await type('Lamp')
    expect(closing()).toBe(false)
  })

  test('stops a link, and goes on through it once agreed to', async () => {
    await render(page())
    await type('Lamps')
    await click('a')
    expect({ asked, went }).toEqual({ asked: ['Leave?'], went: [] })

    answer = true
    await click('a')
    expect(went).toEqual(['/next'])
    // The page may be on screen still, and the next one may be a document load.
    expect(closing()).toBe(false)
  })

  test('leaves a click that opens a new tab alone', async () => {
    await render(page())
    await type('Lamps')
    await click('a', { metaKey: true })
    expect(asked).toEqual([])
  })

  test('a save ends it, and a refused one does not', async () => {
    let refuse = true

    await render(page(async () => (refuse ? { validationErrors: { title: ['Taken'] } } : { data: 1 })))
    await type('Lamps')
    await submit()
    expect(closing()).toBe(true)

    refuse = false
    await submit()
    expect(closing()).toBe(false)
  })

  test('a save that goes to another page ends it too', async () => {
    await render(page(async () => ({ redirected: '/list' })))
    await type('Lamps')
    await submit()
    expect(closing()).toBe(false)
  })

  test('a page that was left asks nothing, and is still unsaved when it is gone back to', async () => {
    const held = (mode: 'visible' | 'hidden') => <Activity mode={mode}>{page()}</Activity>

    await render(held('visible'))
    await type('Lamps')
    await render(held('hidden'))
    expect(closing()).toBe(false)

    await render(held('visible'))
    expect(closing()).toBe(true)
  })

  test("draws the app's own dialog", async () => {
    let request!: LeaveRequest
    const guard = <UnsavedChanges>{(given) => ((request = given), given.open ? <p id="ask">sure?</p> : null)}</UnsavedChanges>

    await render(page(undefined, guard))
    await type('Lamps')
    await click('a')
    expect(asked).toEqual([])
    expect(host.querySelector('#ask')).not.toBeNull()

    await act(async () => request.stay())
    expect(host.querySelector('#ask')).toBeNull()
    expect(went).toEqual([])

    await click('a')
    await act(async () => request.leave())
    expect(went).toEqual(['/next'])
    expect(host.querySelector('#ask')).toBeNull()
  })

  test('`when` says it for an editor that is not a form', async () => {
    await render(<UnsavedChanges when />)
    expect(closing()).toBe(true)

    await render(<UnsavedChanges when={false} />)
    expect(closing()).toBe(false)
  })
})

describe('askToLeave', () => {
  test('goes at once with nothing unsaved, and asks otherwise', async () => {
    let left = 0

    await render(page())
    askToLeave(() => void left++)
    expect(left).toBe(1)

    await type('Lamps')
    askToLeave(() => void left++)
    expect({ left, asked }).toEqual({ left: 1, asked: ['Leave?'] })

    answer = true
    askToLeave(() => void left++)
    expect(left).toBe(2)
  })
})
