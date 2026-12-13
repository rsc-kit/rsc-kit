/**
 * A link's pending state lasts until the page it went to is on screen.
 *
 * navigate() resolves when the new tree is handed to React, not when React
 * has committed it; a page that suspends - a client chunk still loading, a
 * read under Suspense - commits later. Pending used to be cleared on the
 * resolve, so the link said it was done while the old page was still up.
 * Under useTransition the router's own transition joins the link's async
 * action, and pending holds through the commit.
 */

import { registerDom } from './dom'

registerDom()

import { Suspense, act, startTransition, use, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, test } from 'bun:test'
import Link from '../../src/js/Link'
import Form from '../../src/js/Form'

let mounted: Array<{ unmount: () => void }> = []

afterEach(() => {
  for (const root of mounted) act(() => root.unmount())
  mounted = []
  delete (window as any).__rsc_navigate
})

function Page({ chunk }: { chunk: Promise<void> | null }) {
  if (chunk) use(chunk)

  return <p id="page">{chunk ? 'next' : 'first'}</p>
}

describe('a link', () => {
  test('stays pending until the page it went to commits, not when it is handed over', async () => {
    let loaded!: () => void
    const chunk = new Promise<void>((resolve) => (loaded = resolve))
    let show!: (next: Promise<void>) => void

    function App() {
      const [next, setNext] = useState<Promise<void> | null>(null)
      show = setNext

      return (
        <>
          <Link href="/next" id="go">
            Next
          </Link>
          <Suspense fallback={<p id="page">loading</p>}>
            <Page chunk={next} />
          </Suspense>
        </>
      )
    }

    // The router: hands the tree to React in a transition and resolves.
    ;(window as any).__rsc_navigate = async () => {
      startTransition(() => show(chunk))
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    mounted.push(root)
    await act(async () => root.render(<App />))

    const link = container.querySelector('#go')!

    await act(async () => {
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    })

    // Handed over, not yet on screen: the old page is up, the link is pending.
    expect(container.querySelector('#page')!.textContent).toBe('first')
    expect(link.hasAttribute('data-pending')).toBe(true)

    await act(async () => loaded())

    expect(container.querySelector('#page')!.textContent).toBe('next')
    expect(link.hasAttribute('data-pending')).toBe(false)
  })

  test('is not pending once a navigation that failed is over', async () => {
    ;(window as any).__rsc_navigate = async () => {
      throw new Error('offline')
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    mounted.push(root)
    await act(async () =>
      root.render(
        <Link href="/next" id="go">
          Next
        </Link>,
      ),
    )

    const link = container.querySelector('#go')!

    await act(async () => {
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    })

    expect(link.hasAttribute('data-pending')).toBe(false)
  })

  test("runs the cleanup a caller's ref returns, as React does, and does not then hand it null", async () => {
    const calls: Array<string> = []
    const ref = (node: HTMLAnchorElement | null) => {
      calls.push(node ? 'attached' : 'null')

      return () => {
        calls.push('cleaned up')
      }
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () =>
      root.render(
        <Link href="/next" ref={ref}>
          Next
        </Link>,
      ),
    )
    await act(async () => root.unmount())

    expect(calls).toEqual(['attached', 'cleaned up'])
  })
})

describe('a form', () => {
  test("runs the cleanup a caller's ref returns, and does not then hand it null", async () => {
    const calls: Array<string> = []
    const ref = (node: HTMLFormElement | null) => {
      calls.push(node ? 'attached' : 'null')

      return () => {
        calls.push('cleaned up')
      }
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () =>
      root.render(
        <Form action={async () => ({})} ref={ref}>
          <input name="title" />
        </Form>,
      ),
    )
    await act(async () => root.unmount())

    expect(calls).toEqual(['attached', 'cleaned up'])
  })
})

