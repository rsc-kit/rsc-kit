'use client'

import { useContext, useEffect, useMemo, useState } from 'react'
import { useForm } from '@rsc-kit/core/form'
import { useFormStatus } from 'react-dom'
import { Maximize2 } from 'lucide-react'
import type { Field as FieldSpec } from '../resource.js'
import { format } from '../admin/messages.js'
import { Button } from './components/ui/button.js'
import { Field, FieldDescription, FieldError, FieldLabel } from './components/ui/field.js'
import { useMessages } from './messages.js'
import { About, FormFields, RecordKey } from './record-key.js'
import { nest, valuesFrom } from '../values.js'
import { BlockKind, Uploads, uploadNow } from './upload.js'

/**
 * A field the app draws itself: its component edits the value, and press
 * posts it. The value travels as JSON in one hidden input under the field's
 * name, so it submits with the form like any other control.
 *
 * The hidden input is in the HTML the server sent, holding what the record
 * has. A form posted before the component's JavaScript has run - or with
 * none - posts that, and the save keeps what is stored rather than emptying
 * it.
 *
 * `layout: 'full'` draws a button in the form that opens the component over
 * the whole window, for a page editor. It stays inside the form, so closing
 * it keeps what was done until the form is saved.
 */
export function CustomField({
  id,
  field,
  value: stored,
  error,
}: {
  id: string
  field: FieldSpec
  value: unknown
  error: string | undefined
}) {
  const Component = field.component!
  const [value, setValue] = useState(stored)
  const [open, setOpen] = useState(false)
  const { pending } = useFormStatus()
  const messages = useMessages()
  const record = useContext(RecordKey)
  const about = useContext(About)
  const uploads = useContext(Uploads)
  const block = useContext(BlockKind)
  const invalid = error !== undefined
  const form = useFormFields()

  // Escape closes the editor, as a dialog's does - unless the editor used it.
  useEffect(() => {
    if (!open) return

    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setOpen(false)
    }

    document.addEventListener('keydown', close)

    return () => document.removeEventListener('keydown', close)
  }, [open])

  const upload = async (file: File): Promise<{ url: string }> => {
    if (!uploads)
      throw new Error(
        `[press] the custom field ${field.name} has no storage to upload to: { type: 'custom', component, storage }`,
      )

    return uploadNow(uploads, { field: field.name, block, file, failed: messages.uploadFailed })
  }

  const control = (
    <Component
      value={value}
      onChange={setValue}
      name={field.name}
      label={field.label}
      required={field.required}
      error={error}
      disabled={pending}
      record={record}
      about={about}
      data={field.data}
      values={form}
      upload={upload}
    />
  )

  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={id}>
        {field.label}
        {field.required && <span className="text-destructive">*</span>}
      </FieldLabel>
      {/* Nothing yet on a new record: nothing is posted, as for an empty optional field. */}
      <input type="hidden" id={id} name={field.name} value={value === undefined ? '' : JSON.stringify(value)} />
      {field.layout === 'full' ? (
        <>
          <div>
            <Button type="button" variant="outline" onClick={() => setOpen(true)} aria-invalid={invalid || undefined}>
              <Maximize2 data-icon="inline-start" />
              {format(messages.openEditor, { label: field.label })}
            </Button>
          </div>
          {open && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={field.label}
              className="fixed inset-0 z-50 flex flex-col bg-background"
            >
              <div className="flex items-center gap-2 border-b px-4 py-2">
                <span className="text-sm font-medium">{field.label}</span>
                {invalid && <span className="text-sm text-destructive">{error}</span>}
                <Button type="button" size="sm" className="ml-auto" onClick={() => setOpen(false)}>
                  {messages.closeEditor}
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">{control}</div>
            </div>
          )}
        </>
      ) : (
        control
      )}
      {field.description && <FieldDescription>{field.description}</FieldDescription>}
      {invalid && <FieldError>{error}</FieldError>}
    </Field>
  )
}

/**
 * The form's values for a custom field: what the form posts now, read by its
 * fields as the save reads them - until the form is in the page, what it
 * opened with. A form without a custom field never reads them, so typing in
 * it is not a render of the whole form.
 */
function useFormFields(): Record<string, unknown> {
  const { values: posted } = useForm()
  const { fields, values: opened } = useContext(FormFields)

  return useMemo(() => {
    if (posted === null) return nest(fields, opened, new FormData())

    const data = new FormData()

    for (const [name, value] of Object.entries(posted))
      for (const one of Array.isArray(value) ? value : [value]) data.append(name, one)

    return nest(
      fields,
      valuesFrom({ fields }, data, false, (name) => opened[name]),
      data,
    )
  }, [posted, fields, opened])
}
