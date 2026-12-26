'use client'

import type { Field as FieldSpec } from '../resource.js'
import { NumberInput } from './components/ui/number-input.js'
import { useMessages } from './messages.js'

/** A number field's control, loaded by fields.tsx only for a form that has one. */
export function NumberControl({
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

  return (
    <NumberInput
      id={id}
      name={field.name}
      required={field.required}
      placeholder={field.placeholder}
      min={field.min}
      max={field.max}
      step={field.step}
      before={field.prefix}
      after={field.suffix}
      defaultValue={value === undefined || value === null ? '' : String(value)}
      aria-invalid={invalid || undefined}
      locale={words.locale}
      increaseLabel={words.increase}
      decreaseLabel={words.decrease}
    />
  )
}
