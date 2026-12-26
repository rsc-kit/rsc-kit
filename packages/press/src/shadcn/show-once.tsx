'use client'

import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react'
import { navigate } from '@rsc-kit/core/navigate'
import type { Answered, ShowOnce } from '../shown.js'

const ShowOnceDialog = lazy(() =>
  import('./show-once-dialog.js').then((module) => ({ default: module.ShowOnceDialog })),
)

interface Waiting {
  shown: ShowOnce
  to?: string
}

// One for the page, as the toasts are: the row, the sheet or the form that
// asked may be gone by the time its answer is read.
const waiting: Waiting[] = []
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)

  return () => void listeners.delete(listener)
}
const tell = () => listeners.forEach((listener) => listener())

/** Shows what an action answered to be shown once, where it did. */
export function showOnceIn(result: unknown): void {
  const answer = (result as { data?: Answered | null } | null | undefined)?.data

  if (!answer?.shown) return

  waiting.push({ shown: answer.shown, ...(answer.to ? { to: answer.to } : {}) })
  tell()
}

/** Where showOnceIn is shown: a dialog, one at a time, open until the visitor says they have copied it. */
export function ShownOnce() {
  const next = useSyncExternalStore(
    subscribe,
    () => waiting[0],
    () => undefined,
  )
  // Kept while the dialog closes, so it does not empty as it fades.
  const [last, setLast] = useState<Waiting>()

  useEffect(() => {
    if (next) setLast(next)
  }, [next])

  const drawn = next ?? last

  if (!drawn) return null

  return (
    <Suspense fallback={null}>
      <ShowOnceDialog
        open={next !== undefined}
        shown={drawn.shown}
        onDone={() => {
          waiting.shift()
          tell()
          if (drawn.to) void navigate(drawn.to as never)
        }}
        onClosed={() => setLast(undefined)}
      />
    </Suspense>
  )
}
