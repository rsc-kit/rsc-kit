'use client'

import * as React from 'react'
import { OTPField } from '@base-ui/react/otp-field'
import { cn } from 'cn'
import { usePlainFirst } from '../../hooks/use-plain-first.js'
import { Input, inputClassName } from './input.js'

type Props = {
  id: string
  name: string
  /** How many digits. */
  length: number
  /** What a screen reader calls each box, before its number: Code 2. */
  label: string
  'aria-invalid'?: true | undefined
}

/**
 * Base UI's OTP Field: a box per digit, filled by typing, pasting or the
 * phone's own suggestion. A plain input until JavaScript runs, and posted
 * under the same name either way.
 */
function CodeInput({ id, name, length, label, 'aria-invalid': invalid }: Props) {
  const [plain, taken] = usePlainFirst()

  if (!taken)
    return (
      <Input
        ref={plain}
        id={id}
        name={name}
        required
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-invalid={invalid}
      />
    )

  return (
    <OTPField.Root id={id} name={name} length={length} required defaultValue={taken.value} className="flex gap-2">
      {Array.from({ length }, (_, index) => (
        <OTPField.Input
          key={index}
          autoFocus={taken.focused && index === Math.min(taken.value.length, length - 1)}
          aria-label={`${label} ${index + 1}`}
          aria-invalid={invalid}
          data-slot="code-input"
          className={cn(inputClassName, 'h-10 w-10 px-0 text-center text-base tabular-nums md:text-base')}
        />
      ))}
    </OTPField.Root>
  )
}

export { CodeInput }
