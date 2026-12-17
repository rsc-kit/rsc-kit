import { useRef } from 'react'
import type { Field as FieldSpec } from '../resource.js'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select.js'
import { useMessages } from './messages.js'

/** A select field's control, loaded by fields.tsx only for a form that has one. */
export function SelectControl({ id, field, value, invalid }: { id: string; field: FieldSpec; value: unknown; invalid: boolean }) {
  // An optional select can be left empty: its first choice is "None",
  // which arrives as "" and is left out of the values, as any empty
  // optional field is. A required one starts on its first real choice.
  const words = useMessages()
  const options = field.required ? (field.options ?? []) : [{ value: '', label: words.none }, ...(field.options ?? [])]
  const saved = value === null || value === undefined ? '' : String(value)
  // What is chosen now - the saved value, or the visitor's last pick - kept
  // across the remount below.
  const chosen = useRef(saved !== '' || !field.required ? saved : (options[0]?.value ?? ''))
  // Options another field offers only sometimes: when they change, the
  // select starts again on what is chosen if it is still offered. If not,
  // nothing is picked for the visitor: a required select asks "Choose one"
  // and the browser holds the submit; an optional one is "None".
  const offered = options.some((option) => option.value === chosen.current) ? chosen.current : field.required ? null : ''

  return (
    <Select
      key={options.map((option) => option.value).join('\u0000')}
      name={field.name}
      items={options}
      defaultValue={offered}
      required={field.required}
      onValueChange={(next) => {
        chosen.current = next === null || next === undefined ? '' : String(next)
      }}
    >
      <SelectTrigger id={id} aria-invalid={invalid || undefined} className="w-full">
        <SelectValue placeholder={words.chooseOne} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
