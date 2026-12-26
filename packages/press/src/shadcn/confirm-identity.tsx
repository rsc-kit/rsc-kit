'use client'

import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { RefObject } from 'react'
import type { ConfirmIdentityProps } from '../admin/theme.js'
import type { IdentityWays } from '../auth/contract.js'

const IdentityDialog = lazy(() => import('./identity-dialog.js').then((module) => ({ default: module.IdentityDialog })))

interface Asking {
  ways: IdentityWays
  answer: (confirmed: boolean) => void
}

// One for the page, as the toasts are: whatever was refused asks here, and
// goes on once the visitor has answered.
let asking: Asking | null = null
let drawn = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)

  return () => void listeners.delete(listener)
}

function set(next: Asking | null) {
  asking = next
  listeners.forEach((listener) => listener())
}

/** The ways an action's refusal asks to be confirmed by, where something here can ask; else null. */
export function identityAskedIn(refusal: unknown): IdentityWays | null {
  return drawn === 0
    ? null
    : ((refusal as { confirmIdentity?: IdentityWays } | null | undefined)?.confirmIdentity ?? null)
}

/** Asks the visitor who they are: whether they said so. */
export function askIdentity(ways: IdentityWays): Promise<boolean> {
  asking?.answer(false)

  return new Promise((resolve) =>
    set({
      ways,
      answer: (confirmed) => {
        set(null)
        resolve(confirmed)
      },
    }),
  )
}

/**
 * In a form an action may refuse until the visitor says who they are: asks,
 * and sends the form again as it stands.
 */
export function AskAndResend({ refusal, form }: { refusal: unknown; form: RefObject<HTMLFormElement | null> }) {
  const last = useRef<unknown>(undefined)

  useEffect(() => {
    // Once for each refusal, though an effect may run twice.
    if (last.current === refusal) return

    last.current = refusal

    const ways = identityAskedIn(refusal)

    if (ways) void askIdentity(ways).then((confirmed) => confirmed && form.current?.requestSubmit())
  }, [refusal, form])

  return null
}

/** What asks: nothing until an action wants to know. */
export function ConfirmIdentity(props: ConfirmIdentityProps) {
  const now = useSyncExternalStore(
    subscribe,
    () => asking,
    () => null,
  )
  // Kept while the dialog closes, so it does not empty as it fades.
  const [last, setLast] = useState<Asking | null>(null)

  useEffect(() => {
    drawn++

    return () => {
      drawn--
      if (drawn === 0) asking?.answer(false)
    }
  }, [])

  useEffect(() => {
    if (now) setLast(now)
  }, [now])

  const shown = now ?? last

  if (!shown) return null

  return (
    <Suspense fallback={null}>
      <IdentityDialog
        {...props}
        open={now !== null}
        ways={shown.ways}
        onAnswer={(confirmed) => now?.answer(confirmed)}
        onClosed={() => setLast(null)}
      />
    </Suspense>
  )
}
