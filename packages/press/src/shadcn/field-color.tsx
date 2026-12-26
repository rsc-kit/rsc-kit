'use client'

import { useEffect, useRef, useState } from 'react'
import { cn } from 'cn'
import type { Field as FieldSpec } from '../resource.js'
import { format } from '../admin/messages.js'
import { Input } from './components/ui/input.js'
import { InputGroup, InputGroupAddon, inputGroupControlClassName } from './components/ui/input-group.js'
import { useMessages } from './messages.js'

/**
 * A color field's control: the value as text, which is what is posted, and a
 * swatch that opens the browser's own picker - neither shadcn nor Base UI has
 * one. A browser's color input is never empty, so on its own an optional
 * color would be saved as black.
 */
export function ColorControl({
  id,
  field,
  value,
  invalid,
}: {
  id: string
  field: FieldSpec
  value: unknown
  invalid: boolean
}) {
  const words = useMessages()
  const start = String(value ?? '')
  const text = useRef<HTMLInputElement>(null)
  const [shown, setShown] = useState(start)

  useEffect(() => {
    const form = text.current?.form
    const reset = () => setShown(start)

    form?.addEventListener('reset', reset)

    return () => form?.removeEventListener('reset', reset)
  }, [start])

  const pick = (color: string) => {
    const input = text.current

    if (!input) return

    input.value = color
    setShown(color)
    // Conditions, the browser's errors and unsaved changes listen for it.
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  return (
    <InputGroup>
      <InputGroupAddon>
        <input
          type="color"
          aria-label={format(words.pickColor, { label: field.label })}
          value={sixDigits(shown) ?? '#000000'}
          onChange={(event) => pick(event.target.value)}
          onClick={(event) => event.stopPropagation()}
          className={cn(
            'size-5 cursor-pointer appearance-none rounded border bg-transparent p-0 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-moz-color-swatch]:rounded-[3px] [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:rounded-[3px] [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0',
            // Nothing chosen, or not a color yet, is not black.
            sixDigits(shown) === null && '[&::-moz-color-swatch]:opacity-0 [&::-webkit-color-swatch]:opacity-0',
          )}
        />
      </InputGroupAddon>
      <Input
        ref={text}
        id={id}
        name={field.name}
        required={field.required}
        pattern={field.pattern}
        data-pattern-message={field.patternMessage ?? words.checkColor}
        placeholder={field.placeholder ?? '#1d4ed8'}
        defaultValue={start}
        onChange={(event) => setShown(event.target.value)}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        spellCheck={false}
        data-slot="input-group-control"
        className={cn(inputGroupControlClassName, 'h-full font-mono')}
      />
    </InputGroup>
  )
}

/** A hex color as the picker takes one, #abc written out; null for anything else. */
function sixDigits(color: string): string | null {
  if (/^#[\da-f]{6}$/i.test(color)) return color.toLowerCase()
  if (/^#[\da-f]{3}$/i.test(color))
    return `#${[...color.slice(1)].map((digit) => digit + digit).join('')}`.toLowerCase()

  return null
}
