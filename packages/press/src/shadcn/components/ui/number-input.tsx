'use client'

import * as React from 'react'
import { NumberField } from '@base-ui/react/number-field'
import { cn } from 'cn'
import { MinusIcon, PlusIcon } from 'lucide-react'
import { usePlainFirst } from '../../hooks/use-plain-first.js'
import { buttonVariants } from './button.js'
import { Input, inputClassName } from './input.js'
import { InputGroup, InputGroupAddon, inputGroupControlClassName } from './input-group.js'

type Props = Omit<React.ComponentProps<'input'>, 'type' | 'defaultValue' | 'value' | 'min' | 'max' | 'step' | 'ref'> & {
  name: string
  defaultValue: string
  min?: number | undefined
  max?: number | undefined
  step?: number | 'any' | undefined
  /** How numbers are written: messages.locale. */
  locale: string
  /** The buttons' labels, in the form's language. */
  increaseLabel: string
  decreaseLabel: string
  /** What the number is of, before it: a currency. Money is typed, so it has no buttons. */
  unit?: string | undefined
  /** Written before and after it, beside the buttons: '$', 'kg'. */
  before?: string | undefined
  after?: string | undefined
  /** How many digits are always written after the point. */
  digits?: number | undefined
}

// As typed: no thousands separators, and no digits rounded away.
const FORMAT: Intl.NumberFormatOptions = { useGrouping: false, maximumFractionDigits: 20 }

/**
 * Base UI's Number Field, in an input group: typed in the visitor's own
 * notation, stepped with the buttons or the arrow keys. A plain number input
 * until JavaScript runs, and posted under the same name either way.
 */
function NumberInput({ defaultValue, ...rest }: Props) {
  // Written as the control posts it, "12.50" from a database as 12.5: a form
  // measures what changed against what the server sent.
  const props = { ...rest, defaultValue: String(numberOf(defaultValue) ?? '') }
  const [plain, taken] = usePlainFirst()
  const {
    locale: _locale,
    increaseLabel: _increase,
    decreaseLabel: _decrease,
    digits: _digits,
    unit,
    before = unit,
    after,
    step = 'any',
    ...input
  } = props

  if (!taken) {
    if (before === undefined && after === undefined) return <Input ref={plain} type="number" step={step} {...input} />

    return (
      <InputGroup className={input.className}>
        <Input
          ref={plain}
          type="number"
          step={step}
          data-slot="input-group-control"
          {...input}
          className={cn(inputGroupControlClassName, 'h-full tabular-nums')}
        />
        {before !== undefined && <InputGroupAddon>{before}</InputGroupAddon>}
        {after !== undefined && <InputGroupAddon align="inline-end">{after}</InputGroupAddon>}
      </InputGroup>
    )
  }

  return <Stepped {...props} from={taken.value} focused={taken.focused} />
}

function Stepped({
  id,
  name,
  className,
  disabled,
  required,
  defaultValue,
  min,
  max,
  step = 'any',
  locale,
  increaseLabel,
  decreaseLabel,
  from,
  focused,
  unit,
  before = unit,
  after,
  digits = 0,
  ...props
}: Props & { from: string; focused: boolean }) {
  const hidden = React.useRef<HTMLInputElement>(null)
  const [value, setValue] = React.useState(() => numberOf(from))
  const told = React.useRef(value)

  // Everything around the form listens to the named input - conditions, the
  // browser's errors, unsaved changes - and React writes to it in silence.
  React.useEffect(() => {
    const input = hidden.current

    if (!input) return

    // A step is counted from the value attribute when there is no min, and
    // React writes each new value there: every value would be on the step.
    input.defaultValue = defaultValue

    if (told.current === value) return

    told.current = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, [value, defaultValue])

  React.useEffect(() => {
    const form = hidden.current?.form
    const reset = () => setValue(numberOf(defaultValue))

    form?.addEventListener('reset', reset)

    return () => form?.removeEventListener('reset', reset)
  }, [defaultValue])

  const format = React.useMemo(() => (digits > 0 ? { ...FORMAT, minimumFractionDigits: digits } : FORMAT), [digits])
  const button = cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }))

  return (
    <NumberField.Root
      id={id}
      name={name}
      inputRef={hidden}
      value={value}
      onValueChange={setValue}
      min={min}
      max={max}
      step={step}
      // Out of range is said under the field, not changed behind the visitor's back.
      allowOutOfRange
      required={required}
      disabled={disabled}
      locale={locale}
      format={format}
      className="contents"
    >
      <NumberField.Group render={<InputGroup />} className={className}>
        <NumberField.Input
          data-slot="input-group-control"
          className={cn(inputClassName, inputGroupControlClassName, 'h-full tabular-nums')}
          autoFocus={focused}
          {...props}
          onBlur={(event) =>
            // Leaving it is the moment a form checks it, by the name this one has not got.
            hidden.current?.dispatchEvent(
              new FocusEvent('focusout', { bubbles: true, relatedTarget: event.relatedTarget }),
            )
          }
        />
        {before !== undefined && <InputGroupAddon>{before}</InputGroupAddon>}
        {after !== undefined && <InputGroupAddon align="inline-end">{after}</InputGroupAddon>}
        {unit === undefined && (
          <InputGroupAddon align="inline-end" className="gap-0">
            <NumberField.Decrement aria-label={decreaseLabel} className={button}>
              <MinusIcon />
            </NumberField.Decrement>
            <NumberField.Increment aria-label={increaseLabel} className={button}>
              <PlusIcon />
            </NumberField.Increment>
          </InputGroupAddon>
        )}
      </NumberField.Group>
    </NumberField.Root>
  )
}

const numberOf = (text: string): number | null =>
  text.trim() === '' || Number.isNaN(Number(text)) ? null : Number(text)

export { NumberInput }
