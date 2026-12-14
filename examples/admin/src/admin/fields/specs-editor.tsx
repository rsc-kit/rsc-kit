'use client'

import type { CustomFieldProps } from '@rsc-kit/press'

export type Specs = { label: string; value: string }[]

/**
 * A custom field: the product's specifications, as rows of a label and a
 * value. Any client component can be one - a page editor, a map, a colour
 * picker. It is given the value and hands back the next one; press posts it.
 */
export function SpecsEditor({ value, onChange, disabled }: CustomFieldProps<Specs>) {
  const rows = value ?? []
  const set = (at: number, part: 'label' | 'value', text: string) => onChange(rows.map((row, index) => (index === at ? { ...row, [part]: text } : row)))

  return (
    <div className="flex flex-col gap-2 p-4">
      {rows.map((row, index) => (
        <div key={index} className="flex gap-2">
          <input aria-label="Label" className="w-40 rounded-md border px-2 py-1 text-sm" disabled={disabled} value={row.label} onChange={(event) => set(index, 'label', event.target.value)} />
          <input aria-label="Value" className="flex-1 rounded-md border px-2 py-1 text-sm" disabled={disabled} value={row.value} onChange={(event) => set(index, 'value', event.target.value)} />
          <button type="button" className="text-sm text-muted-foreground" disabled={disabled} onClick={() => onChange(rows.filter((_, other) => other !== index))}>
            Remove
          </button>
        </div>
      ))}
      <button type="button" className="self-start text-sm underline" disabled={disabled} onClick={() => onChange([...rows, { label: '', value: '' }])}>
        Add a specification
      </button>
    </div>
  )
}
