'use client'

import { useId, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { Field as FieldSpec } from '../resource.js'
import { format, rowNouns } from '../admin/messages.js'
import { pairKeys, pairValues } from '../values.js'
import { Button } from './components/ui/button.js'
import { FieldDescription, FieldError, FieldLegend, FieldSet } from './components/ui/field.js'
import { Input } from './components/ui/input.js'
import { useMessages } from './messages.js'
import { useHeading } from './sole.js'

/** A stored value as its input shows it: one that is not text is written out, not lost as [object Object]. */
const shown = (value: unknown) => (typeof value === 'string' ? value : value === null ? '' : JSON.stringify(value))

/**
 * Names and their values, an editor adding as many as they like. Each pair is
 * two ordinary named inputs, read back in order, so it submits with the form
 * like any other field.
 */
export function PairsField({ field, value, error }: { field: FieldSpec; value: unknown; error: string | undefined }) {
  const messages = useMessages()
  const heading = useHeading(field.name)
  const named = rowNouns(field)
  const prefix = useId()
  const [pairs, setPairs] = useState(() =>
    Object.entries(typeof value === 'object' && value !== null ? value : {}).map(([key, held], index) => ({
      id: `${prefix}-${index}`,
      key,
      value: shown(held),
    })),
  )
  const [made, setMade] = useState(0)

  const add = () => {
    setPairs((current) => [...current, { id: `${prefix}-new-${made}`, key: '', value: '' }])
    setMade((count) => count + 1)
  }

  return (
    <FieldSet data-invalid={!!error || undefined}>
      <FieldLegend variant="label" className={heading}>
        {field.label}
      </FieldLegend>
      {field.description && <FieldDescription>{field.description}</FieldDescription>}
      {/* Says the field was drawn: with no pairs left nothing else would, and an edit could not empty it. */}
      <input type="hidden" name={field.name} value="" />
      {pairs.length === 0 && <p className="text-sm text-muted-foreground">{format(messages.noRows, named)}</p>}
      {pairs.map((pair, index) => (
        <div key={pair.id} className="flex items-center gap-2">
          <Input
            name={pairKeys(field.name)}
            defaultValue={pair.key}
            placeholder={messages.pairKey}
            aria-label={`${field.label}, ${format(messages.row, { ...named, number: index + 1 })}: ${messages.pairKey}`}
            aria-invalid={!!error || undefined}
            autoComplete="off"
          />
          <Input
            name={pairValues(field.name)}
            defaultValue={pair.value}
            placeholder={messages.pairValue}
            aria-label={`${field.label}, ${format(messages.row, { ...named, number: index + 1 })}: ${messages.pairValue}`}
            aria-invalid={!!error || undefined}
            autoComplete="off"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={messages.remove}
            onClick={() => setPairs((current) => current.filter(({ id }) => id !== pair.id))}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      {error && <FieldError>{error}</FieldError>}
      <div>
        <Button type="button" variant="outline" onClick={add}>
          <Plus />
          {format(messages.addRow, named)}
        </Button>
      </div>
    </FieldSet>
  )
}
