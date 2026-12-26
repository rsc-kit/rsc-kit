'use client'

import { useForm } from '@rsc-kit/core/form'
import type { Field as FieldSpec } from '../resource.js'
import { currencyFrom, decimalsOf, shifted } from '../money.js'
import { NumberInput } from './components/ui/number-input.js'
import { useMessages } from './messages.js'

/**
 * A money field's control: the amount as a person writes it, beside its
 * currency. Kept in minor units, it is shown and typed in major ones, and the
 * save turns it back - so it is right with JavaScript off as well. The schema's
 * limits are of what is saved, so they are turned the same way.
 */
export function MoneyControl({
  id,
  field,
  value,
  currency: opened,
  invalid,
}: {
  id: string
  field: FieldSpec
  value: unknown
  /** The currency the form opened with. */
  currency: unknown
  invalid: boolean
}) {
  const words = useMessages()
  const { values } = useForm()
  const from = currencyFrom(field.currency)
  const typed = from === null ? undefined : values?.[from]
  // A disabled currency is not among what the form posts: it is what the record has.
  const currency = String((Array.isArray(typed) ? typed[0] : typed) ?? opened ?? '')
  const digits = decimalsOf(currency)
  const major = (amount: number) => (field.minorUnits ? shifted(amount, -(digits ?? 0)) : amount)
  // What the record holds is in the currency it opened with, whatever is picked after.
  const places = field.minorUnits ? (decimalsOf(String(opened ?? '')) ?? 0) : 0

  return (
    <NumberInput
      id={id}
      name={field.name}
      required={field.required}
      placeholder={field.placeholder}
      min={field.min === undefined ? undefined : major(field.min)}
      max={field.max === undefined ? undefined : major(field.max)}
      step={field.step ?? (digits === null ? 'any' : shifted(1, -digits))}
      defaultValue={
        value === undefined || value === null || value === '' ? '' : String(shifted(String(value), -places))
      }
      aria-invalid={invalid || undefined}
      locale={words.locale}
      increaseLabel={words.increase}
      decreaseLabel={words.decrease}
      unit={currency.toUpperCase()}
      digits={digits ?? 0}
    />
  )
}
