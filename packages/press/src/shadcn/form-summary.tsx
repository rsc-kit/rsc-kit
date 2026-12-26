'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useForm } from '@rsc-kit/core/form'
import type { SummaryOf } from '../resource.js'
import type { Messages } from '../admin/messages.js'

/** How long after the last change the server is asked. */
const PAUSE = 300

/**
 * What the server makes of the form as it is filled in: a total, a quote.
 * Asked a moment after the last change, with what the form would post - its
 * files left out, which are the save's to send. An answer overtaken by a
 * later one is dropped, and the last stays, dimmed, until the next is here.
 */
export function FormSummary({ first, update, messages }: SummaryOf & { messages: Messages }) {
  const { values } = useForm()
  const [drawn, setDrawn] = useState<ReactNode>(first)
  const [state, setState] = useState<'current' | 'asking' | 'failed'>('current')
  const asked = useRef(0)
  const now = values && JSON.stringify(values)
  // The form as what is drawn has it: as it opened, unless in a sheet, which opens with nothing drawn.
  const of = useRef(first === undefined ? '' : null)
  const ask = useRef(update)

  ask.current = update

  useEffect(() => {
    if (now === null) return

    const mine = ++asked.current

    of.current ??= now
    if (of.current === now) return setState('current')

    setState('asking')

    const timer = setTimeout(async () => {
      const form = new FormData()

      for (const [name, value] of Object.entries(JSON.parse(now) as Record<string, string | string[]>))
        for (const one of Array.isArray(value) ? value : [value]) form.append(name, one)

      const answer = await ask.current(form).catch(() => null)

      if (mine !== asked.current) return
      if (!answer || !('data' in answer)) return setState('failed')

      of.current = now
      setDrawn(answer.data)
      setState('current')
    }, PAUSE)

    return () => clearTimeout(timer)
  }, [now])

  return (
    <div role="status" aria-busy={state === 'asking'} className="text-sm has-[>div:only-child:empty]:hidden">
      <div className={state === 'current' ? undefined : 'opacity-60 transition-opacity'}>{drawn}</div>
      {state === 'failed' && <p className="mt-2 text-muted-foreground">{messages.summaryFailed}</p>}
    </div>
  )
}
