/**
 * A client component that calls a server action, tested through its handlers.
 *
 * This is the recipe in the testing guide, run: a DOM registered once, the
 * actions module replaced, the component mounted and clicked inside `act`. No
 * fake of React's internals - the handler is the one the component wrote.
 */

import './domBeforeImports'

import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, mock, test } from 'bun:test'

let appsPause: (id: string) => Promise<unknown> = async () => ({})
let invitesAccept: (token: string) => Promise<unknown> = async () => ({ data: '' })
const visited: string[] = []

mock.module('./redirectedStubs.fixture', () => ({
  appsPause: (id: string) => appsPause(id),
  invitesAccept: (token: string) => invitesAccept(token),
}))

const { appsPause: stubPause, invitesAccept: stubAccept } = await import('./redirectedStubs.fixture')

function Pause() {
  const [status, setStatus] = useState('idle')

  return (
    <button
      onClick={async () => {
        const result = await stubPause('a1')

        if (result.redirected) return

        setStatus(result.serverError ?? 'paused')
      }}
    >
      {status}
    </button>
  )
}

function Accept() {
  return (
    <button
      onClick={async () => {
        const { data: id } = await stubAccept('tok')

        if (id === undefined) return

        visited.push(`/t/${id}`)
      }}
    >
      accept
    </button>
  )
}

const click = async (node: React.ReactNode) => {
  const host = document.createElement('div')

  document.body.append(host)

  await act(async () => {
    createRoot(host).render(node)
  })

  await act(async () => {
    host.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })

  return host
}

beforeEach(() => {
  document.body.innerHTML = ''
  visited.length = 0
})

describe('a component calling a stub', () => {
  test('reports success when the call did what it asked', async () => {
    appsPause = async () => ({})

    expect((await click(<Pause />)).textContent).toBe('paused')
  })

  test('shows a refusal, which resolves rather than throws', async () => {
    appsPause = async () => ({ serverError: 'Already paused' })

    expect((await click(<Pause />)).textContent).toBe('Already paused')
  })

  test('reports nothing when the call was redirected', async () => {
    appsPause = async () => ({ redirected: '/login' })

    expect((await click(<Pause />)).textContent).toBe('idle')
  })

  test('navigates to what it was given, and not to a redirect read as text', async () => {
    invitesAccept = async () => ({ data: 'team-9' })
    await click(<Accept />)

    invitesAccept = async () => ({ redirected: '/login' })
    await click(<Accept />)

    expect(visited).toEqual(['/t/team-9'])
  })
})
