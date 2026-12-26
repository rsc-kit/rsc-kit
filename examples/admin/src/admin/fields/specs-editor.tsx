'use client'

import type { CustomFieldProps } from '@rsc-kit/press'

export type Specs = { label: string; value: string }[]

/**
 * A custom field: the product's specifications, as rows of a label and a
 * value. Any client component can be one - a page editor, a map, a colour
 * picker. It is given the value and hands back the next one; press posts it.
 * `values` is the rest of the form as it is typed: the name here. `data` is
 * what the resource loaded for it on the server: labels to suggest.
 */
export function SpecsEditor({
  value,
  onChange,
  disabled,
  values,
  data,
}: CustomFieldProps<Specs, { labels: string[] }>) {
  const rows = value ?? []
  const name = typeof values.name === 'string' ? values.name : ''
  const set = (at: number, part: 'label' | 'value', text: string) =>
    onChange(rows.map((row, index) => (index === at ? { ...row, [part]: text } : row)))

  return (
    <div className="flex flex-col gap-2 p-4">
      <p className="text-sm text-muted-foreground">
        {name ? `What a buyer reads about ${name}.` : 'What a buyer reads about this product.'}
      </p>
      <datalist id="spec-labels">
        {data.labels.map((label) => (
          <option key={label} value={label} />
        ))}
      </datalist>
      {rows.map((row, index) => (
        <div key={index} className="flex gap-2">
          <input
            aria-label="Label"
            list="spec-labels"
            className="w-40 rounded-md border px-2 py-1 text-sm"
            disabled={disabled}
            value={row.label}
            onChange={(event) => set(index, 'label', event.target.value)}
          />
          <input
            aria-label="Value"
            className="flex-1 rounded-md border px-2 py-1 text-sm"
            disabled={disabled}
            value={row.value}
            onChange={(event) => set(index, 'value', event.target.value)}
          />
          <button
            type="button"
            className="text-sm text-muted-foreground"
            disabled={disabled}
            onClick={() => onChange(rows.filter((_, other) => other !== index))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="self-start text-sm underline"
        disabled={disabled}
        onClick={() => onChange([...rows, { label: '', value: '' }])}
      >
        Add a specification
      </button>
    </div>
  )
}
