import type { Field as FieldSpec } from '../resource.js'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select.js'
import { useMessages } from './messages.js'

/** A select field's control, loaded by fields.tsx only for a form that has one. */
export function SelectControl({ id, field, value, invalid }: { id: string; field: FieldSpec; value: unknown; invalid: boolean }) {
  // An optional select can be left empty: its first choice is "None",
  // which arrives as "" and is left out of the values, as any empty
  // optional field is. A required one starts on its first real choice.
  const none = useMessages().none
  const options = field.required ? (field.options ?? []) : [{ value: '', label: none }, ...(field.options ?? [])]

  return (
    <Select name={field.name} items={options} defaultValue={value === null || value === undefined ? (options[0]?.value ?? '') : String(value)}>
      <SelectTrigger id={id} aria-invalid={invalid || undefined} className="w-full">
        <SelectValue />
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
