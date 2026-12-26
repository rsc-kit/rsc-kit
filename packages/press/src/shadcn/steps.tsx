'use client'

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import type { Field as FieldSpec, FormSection } from '../resource.js'
import { format } from '../admin/messages.js'
import { Button } from './components/ui/button.js'
import { useMessages } from './messages.js'
import { cn } from 'cn'

export interface Step {
  section: FormSection | null
  fields: FieldSpec[]
}

/**
 * The steps a form's sections make: one per section, and the fields named
 * in none joined to the last - a step with no title would have nothing to
 * say in the header. A form whose sections hold none of its fields is one
 * step.
 */
export function stepsOf(groups: Step[]): Step[] {
  const last = groups[groups.length - 1]

  if (groups.length < 2 || last?.section !== null) return groups

  const before = groups[groups.length - 2]!

  return [...groups.slice(0, -2), { section: before.section, fields: [...before.fields, ...last.fields] }]
}

/**
 * Names that cover a step's fields for validate(): each field, and inside a
 * blocks or list field each item's own - `content.*.*`, as the server names
 * them.
 */
export const checkedNames = (fields: FieldSpec[]): string[] => [
  ...new Set(
    fields.flatMap((field) => [
      field.name,
      ...(field.type === 'blocks' || field.type === 'list' ? [`${field.name}.*.*`] : []),
      ...(field.group ? [field.group.name] : []),
    ]),
  ),
]

/**
 * A form in steps, inside the one <Form>: every step is drawn and the ones
 * not shown are hidden, never unmounted, so what was typed in them is still
 * there and still sent. Next checks the step's fields - the browser's
 * constraints, then the server with nothing saved - before the next is
 * shown; the last step's button sends the whole form.
 *
 * A step whose every field a condition hides is passed over. A refusal on a
 * field of another step - the browser's on send, or the server's - goes to
 * that step. Until the page hydrates every step shows, one under another:
 * without JavaScript the form is the sectioned form, and works as it does.
 */
export function Steps({
  steps,
  hidden,
  validate,
  validating,
  pending,
  submit,
  busy,
  cancel,
  after,
  children,
}: {
  steps: Step[]
  /** The fields a condition hides now. */
  hidden: ReadonlySet<string>
  validate: (...fields: string[]) => Promise<boolean>
  validating: boolean
  pending: boolean
  submit: string
  /** The submit button's words while it works. */
  busy: string
  /** Drawn before the buttons: the way out of the form, if it has one. */
  cancel?: ReactNode
  /** Under the steps, above the buttons: the form's own refusal. */
  after?: ReactNode
  /** One step's body. */
  children: (step: Step, index: number) => ReactNode
}) {
  const messages = useMessages()
  const root = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [at, setAt] = useState(0)
  const shown = steps.flatMap((step, index) => (step.fields.every((field) => hidden.has(field.name)) ? [] : [index]))
  // A step a condition has just emptied is not where anyone can be.
  const current = shown.includes(at) ? at : (shown.find((index) => index > at) ?? shown[shown.length - 1] ?? 0)
  const position = shown.indexOf(current)
  const last = position === shown.length - 1
  const wasPending = useRef(pending)

  useEffect(() => setReady(true), [])

  const go = (index: number) => {
    setAt(index)
    // Focus to the step, for a screen reader and the keyboard, and the step
    // into view: a long one's Next is far below its top.
    requestAnimationFrame(() => {
      const step = root.current?.querySelector<HTMLElement>(`[data-step="${index}"]`)

      step?.focus({ preventScroll: true })
      root.current?.scrollIntoView({ block: 'nearest' })
    })
  }

  const stepOf = (element: Element | null): number | null => {
    const step = element?.closest<HTMLElement>('[data-step]')

    return step ? Number(step.dataset.step) : null
  }

  // Sent from the last step with a field wrong on an earlier one - changed
  // since its Next, or required by a condition another step set: the browser
  // refuses it, and the visitor is taken to it. The first refused wins.
  useEffect(() => {
    const element = root.current

    if (!element || !ready) return

    let moved = false
    const onInvalid = (event: Event) => {
      const index = stepOf(event.target as Element)

      if (moved || index === null) return

      moved = true
      setTimeout(() => (moved = false))
      setAt(index)
    }

    element.addEventListener('invalid', onInvalid, true)

    return () => element.removeEventListener('invalid', onInvalid, true)
  }, [ready])

  // Refused by the server once sent: to the first step holding a refused
  // field, unless the one shown holds one too.
  useEffect(() => {
    const finished = wasPending.current && !pending

    wasPending.current = pending

    if (!finished || !root.current) return

    const refused = [...root.current.querySelectorAll('[aria-invalid="true"], [data-invalid="true"]')]
    const where = refused.map(stepOf).filter((index): index is number => index !== null)

    if (where.length > 0 && !where.includes(current)) go(Math.min(...where))
  })

  const next = async () => {
    const step = root.current?.querySelector(`[data-step="${current}"]`)
    let passes = true

    // The browser's constraints first, for this step's controls alone: each
    // one that fails says why under its field.
    for (const control of step?.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      'input, select, textarea',
    ) ?? []) {
      if (!control.checkValidity()) passes = false
    }

    if (!passes || !(await validate(...checkedNames(steps[current]!.fields)))) return

    go(shown[position + 1]!)
  }

  // Enter in a field sends a form. Before the last step it means Next.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement

    if (
      !ready ||
      last ||
      event.key !== 'Enter' ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLButtonElement
    )
      return
    if (!(target instanceof HTMLInputElement)) return

    event.preventDefault()
    void next()
  }

  return (
    <div ref={root} className="flex flex-col gap-6" onKeyDown={onKeyDown}>
      {ready && shown.length > 1 && (
        <ol
          aria-label={format(messages.stepOf, { step: position + 1, count: shown.length })}
          className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"
        >
          {shown.map((index, number) => {
            const done = number < position
            const here = index === current
            const label = (
              <>
                <span
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs',
                    here && 'border-primary bg-primary text-primary-foreground',
                    done && 'border-primary text-primary',
                  )}
                >
                  {done ? <Check className="size-3.5" /> : number + 1}
                </span>
                <span className={cn(!here && 'text-muted-foreground')}>{steps[index]!.section?.title}</span>
              </>
            )

            return (
              <li key={index} aria-current={here ? 'step' : undefined}>
                {/* Back to a step already passed, never ahead of the checks. */}
                {done ? (
                  <button
                    type="button"
                    className="flex items-center gap-2 rounded-md hover:underline"
                    onClick={() => go(index)}
                  >
                    {label}
                  </button>
                ) : (
                  <span className="flex items-center gap-2">{label}</span>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {steps.map((step, index) => (
        <div key={index} data-step={index} tabIndex={-1} hidden={ready && index !== current} className="outline-none">
          {children(step, index)}
        </div>
      ))}
      {after}
      <div className="flex justify-end gap-2">
        {cancel}
        {ready && position > 0 && (
          <Button type="button" variant="outline" onClick={() => go(shown[position - 1]!)}>
            {messages.previousStep}
          </Button>
        )}
        {ready && !last ? (
          <Button type="button" disabled={validating} onClick={() => void next()}>
            {messages.nextStep}
          </Button>
        ) : (
          <Button type="submit" disabled={pending}>
            {pending ? busy : submit}
          </Button>
        )}
      </div>
    </div>
  )
}
