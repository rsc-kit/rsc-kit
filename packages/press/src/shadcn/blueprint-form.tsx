'use client'

import { useId, useMemo, useRef } from 'react'
import Form from '@rsc-kit/core/form'
import { Honeypot } from '@rsc-kit/core/honeypot'
import { CircleCheck } from 'lucide-react'
import type { FormProps } from '../forms/theme.js'
import { currencyFrom, decimalsOf, shifted } from '../money.js'
import { Button } from './components/ui/button.js'
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from './components/ui/field.js'
import { FieldIds, allHidden, FieldList, Unseen, useBrowserErrors, useConditions } from './fields.js'
import { refusedIn, useMessages } from './messages.js'
import { gridOf, SECTION } from './columns.js'
import { Uploads } from './upload.js'
import { FormFields } from './record-key.js'
import { groupsOf } from './resource-form.js'
import { Steps, stepsOf } from './steps.js'
import { useBrowserCheck } from './browser-check.js'

/**
 * A blueprint's form in a page, drawn with the same fields as the panel's:
 * the browser checks each one first, and the server's refusals land under the
 * same fields. Once sent it says so in its place - or the action redirects.
 * No card around it: it sits in the app's own page, which decides that.
 */
export function BlueprintForm({
  action,
  fields,
  values,
  uploads,
  submit,
  done,
  honeypot,
  sections,
  steps,
  precognitive,
  checks,
}: FormProps) {
  const ids = useId()
  const form = useRef<HTMLFormElement>(null)
  const browser = useBrowserErrors(form)
  const states = useConditions(form, fields, values)
  const formFields = useMemo(() => ({ fields, values }), [fields, values])
  const messages = useMessages()
  const schema = useBrowserCheck(checks, form, fields)

  return (
    <Uploads value={uploads ?? null}>
      <FormFields value={formFields}>
        <FieldIds value={`${ids}field-`}>
          <Form action={action} ref={form} {...(schema ? { schema } : {})} {...(precognitive ? { precognitive } : {})}>
            {({
              pending,
              error: server,
              formError: given,
              formRetryAfter,
              succeeded,
              data,
              validate,
              validateInBrowser,
              validating,
            }) => {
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
              const shown = { ...values, ...typed(fields, data) }
              // For bots: the engine drops a post with it filled before the action runs.
              const trap = honeypot !== undefined && <Honeypot name={honeypot} />
              const refused = (
                <>
                  <Unseen fields={fields} states={states} error={error} />
                  {formError && (
                    <p role="alert" className="text-sm text-destructive">
                      {formError}
                    </p>
                  )}
                </>
              )

              if (sections && sections.length > 0) {
                const groups = groupsOf(sections, fields)
                // A section is a heading and its fields here, not a card: the
                // page around the form decides how it looks.
                const body = ({ section, fields: held }: (typeof groups)[number]) => (
                  <FieldSet className={SECTION}>
                    {section && <FieldLegend>{section.title}</FieldLegend>}
                    {section?.description && <FieldDescription>{section.description}</FieldDescription>}
                    <FieldGroup className={gridOf(section?.columns)}>
                      <FieldList
                        fields={held}
                        values={shown}
                        error={error}
                        states={states}
                        {...(section?.columns ? { columns: section.columns } : {})}
                      />
                    </FieldGroup>
                  </FieldSet>
                )

                if (steps) {
                  return (
                    <>
                      {trap}
                      <Steps
                        steps={stepsOf(groups)}
                        hidden={states.hidden}
                        validate={
                          (typeof steps === 'object' && !steps.server ? validateInBrowser : validate) as (
                            ...fields: string[]
                          ) => Promise<boolean>
                        }
                        validating={validating}
                        pending={pending}
                        submit={submit}
                        busy={messages.sending}
                        after={refused}
                      >
                        {body}
                      </Steps>
                    </>
                  )
                }

                return (
                  <FieldGroup>
                    {groups.map((group, index) => (
                      <div
                        key={group.section?.title ?? `rest-${index}`}
                        className={allHidden(group.fields, states) ? 'hidden' : undefined}
                      >
                        {body(group)}
                      </div>
                    ))}
                    {trap}
                    {refused}
                    <div>
                      <Button type="submit" disabled={pending}>
                        {pending ? messages.sending : submit}
                      </Button>
                    </div>
                  </FieldGroup>
                )
              }

              return (
                <FieldGroup>
                  <FieldList fields={fields} values={shown} error={error} states={states} />
                  {trap}
                  {refused}
                  <div>
                    <Button type="submit" disabled={pending}>
                      {pending ? messages.sending : submit}
                    </Button>
                  </div>
                </FieldGroup>
              )
            }}
          </Form>
        </FieldIds>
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
    if (
      field.type === 'file' ||
      field.type === 'image' ||
      field.type === 'blocks' ||
      field.type === 'list' ||
      field.type === 'custom' ||
      field.type === 'keyvalue' ||
      field.type === 'lines'
    )
      continue
    if (data[field.name] === undefined) continue

    kept[field.name] = data[field.name]

    // Typed as it is written, and drawn from what would be stored.
    if (field.type === 'money' && field.minorUnits) {
      const from = currencyFrom(field.currency)
      const currency = from === null ? field.currency : data[from]
      const amount = shifted(String(data[field.name]), decimalsOf(String(currency ?? '')) ?? 0)

      if (!Number.isNaN(amount)) kept[field.name] = amount
    }
  }

  return kept
}
