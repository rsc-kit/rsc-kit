'use client'

import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import { english, format, merged } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'

const Words = createContext<Messages>(english)

/**
 * The words the theme's client components draw, for everything inside it.
 * The Shell mounts it with the panel's messages, so the table, the form's
 * fields and the confirmations below it speak the panel's language.
 *
 * A blueprint's form drawn in an app's own page is outside any panel: wrap
 * it in one to translate its fields' words - None, Remove, Sending… -
 * with any of english's keys:
 *
 *     <PressMessages messages={t.press}><ContactForm /></PressMessages>
 */
export function PressMessages({ messages, children }: { messages: Partial<Messages>; children: ReactNode }) {
  const words = useMemo(() => merged(messages), [messages])

  return <Words.Provider value={words}>{children}</Words.Provider>
}

/** The words for this part of the page: the nearest PressMessages', else English. */
export function useMessages(): Messages {
  return useContext(Words)
}

/**
 * A form's refusal in the panel's words: the app's own message as it wrote
 * it, and a 429 from something in front of the app - which only says it in
 * English - as tooManyAttempts.
 */
export function refusedIn(
  messages: Messages,
  formError: string | undefined,
  retryAfter: number | null | undefined,
): string | undefined {
  if (formError === undefined || retryAfter === undefined) return formError

  return retryAfter === null ? messages.tooManyAttemptsLater : format(messages.tooManyAttempts, { seconds: retryAfter })
}

/** A region that is loading, labelled in the panel's words: Loading is drawn before the panel knows them, inside the Shell that does. */
export function Busy({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={className} aria-busy="true" aria-label={useMessages().loading}>
      {children}
    </div>
  )
}
