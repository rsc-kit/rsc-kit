'use client'

import { useId, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { Field as FieldSpec } from '../resource.js'
import { format, rowNouns } from '../admin/messages.js'
import { Button } from './components/ui/button.js'
import { FieldDescription, FieldError, FieldLegend, FieldSet } from './components/ui/field.js'
import { Input } from './components/ui/input.js'
import { useMessages } from './messages.js'
import { useHeading } from './sole.js'

/**
 * A list of text, an input for each, all under the field's own name and read
 * back in order. One left empty is not saved.
 */
export function LinesField({ field, value, error }: { field: FieldSpec; value: unknown; error: string | undefined }) {
  const messages = useMessages()
  const heading = useHeading(field.name)
  const named = rowNouns(field)
  const prefix = useId()
  const [lines, setLines] = useState(() =>
    // One that has to be filled in opens with a line to do it in.
    (Array.isArray(value) && value.length > 0 ? value : field.required ? [''] : []).map((line, index) => ({
      id: `${prefix}-${index}`,
      value: String(line),
    })),
  )
  const [made, setMade] = useState(0)
  const [asked, setAsked] = useState(field.required)

  // A condition can ask for it later, once the form is open.
  if (asked !== field.required) {
    setAsked(field.required)
    if (field.required && lines.length === 0) setLines([{ id: `${prefix}-first`, value: '' }])
  }

  const add = () => {
    setLines((current) => [...current, { id: `${prefix}-new-${made}`, value: '' }])
    setMade((count) => count + 1)
  }

  return (
    <FieldSet data-invalid={!!error || undefined}>
      <FieldLegend variant="label" className={heading}>
        {field.label}
        {field.required && <span className="ms-2 text-destructive">*</span>}
      </FieldLegend>
      {field.description && <FieldDescription>{field.description}</FieldDescription>}
      {/* Says the field was drawn: with no lines left nothing else would, and an edit could not empty it. */}
      <input type="hidden" name={field.name} value="" />
      {lines.map((line, index) => (
        <div key={line.id} className="flex items-center gap-2">
          <Input
            name={field.name}
            defaultValue={line.value}
            minLength={field.minLength}
            maxLength={field.maxLength}
            pattern={field.pattern}
            data-pattern-message={field.patternMessage}
            placeholder={field.placeholder}
            aria-label={`${field.label}, ${format(messages.row, { ...named, number: index + 1 })}`}
            aria-invalid={!!error || undefined}
            autoComplete="off"
            // One just added is the one about to be typed in.
            autoFocus={line.id.startsWith(`${prefix}-new-`)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={messages.remove}
            onClick={() => setLines((current) => current.filter(({ id }) => id !== line.id))}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      {error && <FieldError>{error}</FieldError>}
      <div>
        <Button type="button" variant="outline" onClick={add}>
          <Plus />
          {messages.addLine}
        </Button>
      </div>
    </FieldSet>
  )
}
