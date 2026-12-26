'use client'

import { toast } from './components/ui/toast.js'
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
