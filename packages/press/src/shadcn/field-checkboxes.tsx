'use client'

import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { groupsOf } from '../options.js'
import type { Option } from '../resource.js'
import { format } from '../admin/messages.js'
import { Checkbox } from './components/ui/checkbox.js'
import { Choice } from './choice.js'
import { useMessages } from './messages.js'
import { useTold } from './hooks/use-told.js'

/**
 * Several choices with every one in sight: a checkbox each, posted under the
 * field's name as a select of several posts its picks. One box over them all
 * ticks the lot, and so does one beside each heading.
 */
export function Checkboxes({
  id,
  name,
  options,
  value,
  required,
  invalid,
  control,
  onPick,
}: {
  id: string
  name: string
  options: Option[]
  value: string[]
  required: boolean
  invalid: boolean
  /** The control's element, for whoever looks for the form it is in. */
  control: RefObject<HTMLElement | null>
  onPick: (values: string[]) => void
}) {
  const messages = useMessages()
  const [picked, setPicked] = useState(() => new Set(value))
  const first = useRef<HTMLInputElement>(null)
  const headings = useId()
  const ticked = (among: Option[]) => among.filter((option) => picked.has(option.value)).length
  const set = (among: Option[], on: boolean) => {
    const next = new Set(picked)

    for (const option of among) on ? next.add(option.value) : next.delete(option.value)

    setPicked(next)
    // In the options' order, whatever order they were ticked in.
    onPick(options.filter((option) => next.has(option.value)).map((option) => option.value))
  }
  const all = (among: Option[]) => {
    const count = ticked(among)

    return {
      checked: among.length > 0 && count === among.length,
      indeterminate: count > 0 && count < among.length,
      onCheckedChange: (on: boolean) => set(among, on),
    }
  }

  // The browser has no "at least one of these", and required on one box asks
  // for that box. Said on the first, so a submit is held and focus goes there.
  const missing = required && ticked(options) === 0

  useEffect(() => {
    first.current?.setCustomValidity(missing ? format(messages.checkMinItems, { min: 1 }) : '')
  }, [missing, messages])

  // Ticking many at once sends no event of its own.
  useTold(first, [...picked].sort().join('\u0000'))

  return (
    <div
      ref={control as RefObject<HTMLDivElement | null>}
      className="overflow-hidden rounded-lg border data-invalid:border-destructive"
      data-invalid={invalid || undefined}
    >
      {options.length > 1 && (
        <div className="flex items-center justify-between gap-2 border-b bg-muted/50 px-3 py-2 text-sm">
          <label className="flex items-center gap-2 font-medium">
            <Checkbox {...all(options)} />
            {messages.selectAll}
          </label>
          <span className="text-muted-foreground tabular-nums" aria-live="polite">
            {format(messages.selected, { count: ticked(options) })}
          </span>
        </div>
      )}
      <div className="divide-y">
        {groupsOf(options).map(({ label, options: among }, index) => (
          <div
            key={label ?? ''}
            className="grid gap-3 p-3"
            {...(label ? { role: 'group', 'aria-labelledby': `${headings}${index}` } : {})}
          >
            {label && (
              <label className="flex w-fit items-center gap-2 text-sm font-medium">
                <Checkbox {...all(among)} />
                <span id={`${headings}${index}`}>{label}</span>
              </label>
            )}
            <div className={label ? 'grid gap-3 pl-6 sm:grid-cols-2' : 'grid gap-3 sm:grid-cols-2'}>
              {among.map((option) => {
                const lead = option === options[0]

                return (
                  <label key={option.value} className="flex items-start gap-2 text-sm">
                    <Checkbox
                      {...(lead ? { id, inputRef: first } : {})}
                      className="mt-0.5"
                      name={name}
                      value={option.value}
                      checked={picked.has(option.value)}
                      aria-invalid={invalid || undefined}
                      onCheckedChange={(on) => set([option], on)}
                    />
                    <Choice option={option} />
                  </label>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
