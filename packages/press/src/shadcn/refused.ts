'use client'

import { useTransition } from 'react'
import { toast } from './components/ui/toast.js'
import { askIdentity, identityAskedIn } from './confirm-identity.js'
import { showOnceIn } from './show-once.js'

/**
 * An action's refusal, shown as an error toast - "Take it off that page
 * first." - and true when there was none. What a table runs has no form to
 * show it under, and its dialog closes either way. What it answers to be
 * shown once is shown.
 */
export function told(result: unknown): boolean {
  const answer = result as
    { serverError?: string; validationErrors?: Record<string, string[] | undefined> } | null | undefined
  const said =
    answer?.serverError ?? Object.values(answer?.validationErrors ?? {}).find((messages) => messages?.length)?.[0]

  if (said) toast(said, 'error')
  else showOnceIn(result)

  return !said
}

/**
 * Runs an action and says how it went, asking the visitor who they are first
 * where it wants to know. `close` closes whatever asked before that, and
 * `done` is told when it was done rather than refused.
 *
 * The transition ends before the question: held open for the answer, it would
 * hold back every other one too - the dialog's own form among them.
 */
export function useRun(): [
  running: boolean,
  run: (work: () => Promise<unknown> | undefined, close: () => void, done?: () => void) => void,
] {
  const [running, start] = useTransition()

  const run = (work: () => Promise<unknown> | undefined, close: () => void, done?: () => void, again = false) =>
    start(async () => {
      const answer = await work()
      const ways = again ? null : identityAskedIn((answer as { refusal?: unknown } | null | undefined)?.refusal)

      if (ways) void askIdentity(ways).then((confirmed) => confirmed && run(work, close, done, true))
      else if (told(answer)) done?.()

      close()
    })

  return [running, run]
}
