'use client'

import { useMemo, useRef } from 'react'
import Form from '@rsc-kit/core/form'
import { Honeypot } from '@rsc-kit/core/honeypot'
import { CircleCheck } from 'lucide-react'
import type { FormProps } from '../forms/theme.js'
import { Button } from './components/ui/button.js'
import { FieldGroup } from './components/ui/field.js'
import { FieldList, useBrowserErrors, useConditions } from './fields.js'
import { refusedIn, useMessages } from './messages.js'
import { Uploads } from './upload.js'
import { FormFields } from './record-key.js'

/**
 * A blueprint's form in a page, drawn with the same fields as the panel's:
 * the browser checks each one first, and the server's refusals land under the
 * same fields. Once sent it says so in its place - or the action redirects.
 * No card around it: it sits in the app's own page, which decides that.
 */
export function BlueprintForm({ action, fields, values, uploads, submit, done, honeypot }: FormProps) {
  const form = useRef<HTMLFormElement>(null)
  const browser = useBrowserErrors(form)
  const states = useConditions(form, fields, values)
  const formFields = useMemo(() => ({ fields, values }), [fields, values])
  const messages = useMessages()

  return (
    <Uploads value={uploads ?? null}>
      <FormFields value={formFields}>
        <Form action={action} ref={form}>
          {({ pending, error: server, formError: given, formRetryAfter, succeeded, data }) => {
            if (succeeded && done !== undefined) {
              return (
                <p role="status" className="flex items-center gap-2 text-sm">
                  <CircleCheck className="size-4 text-muted-foreground" />
                  {done}
                </p>
              )
            }

            const error = (name: string) => browser[name] ?? server(name)
            const formError = refusedIn(messages, given, formRetryAfter)

            return (
              <FieldGroup>
                <FieldList fields={fields} values={{ ...values, ...typed(fields, data) }} error={error} states={states} />
                {/* For bots: the engine drops a post with it filled before the action runs. */}
                {honeypot !== undefined && <Honeypot name={honeypot} />}
                {formError && (
                  <p role="alert" className="text-sm text-destructive">
                    {formError}
                  </p>
                )}
                <div>
                  <Button type="submit" disabled={pending}>
                    {pending ? messages.sending : submit}
                  </Button>
                </div>
              </FieldGroup>
            )
          }}
        </Form>
      </FormFields>
    </Uploads>
  )
}

/**
 * What was sent, for the fields it can go back into: after a refusal with no
 * javascript the page renders again, and the form hands back what was typed
 * so the visitor does not type it twice. A file cannot be put back in an
 * input, and blocks are drawn from their own value; with javascript the
 * fields are already holding it, and a new default changes nothing.
 */
function typed(fields: FormProps['fields'], data: Record<string, unknown>): Record<string, unknown> {
  const kept: Record<string, unknown> = {}

  for (const field of fields) {
    if (field.type === 'file' || field.type === 'image' || field.type === 'blocks' || field.type === 'list' || field.type === 'custom') continue
    if (data[field.name] !== undefined) kept[field.name] = data[field.name]
  }

  return kept
}
