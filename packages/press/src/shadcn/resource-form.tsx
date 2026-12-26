'use client'

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import Form from '@rsc-kit/core/form'
import { ChevronDown } from 'lucide-react'
import type { BrowserChecks, Field as FieldSpec, FormSection, StepsOption, SummaryOf } from '../resource.js'
import { Button } from './components/ui/button.js'
import { LinkButton } from './link-button.js'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './components/ui/card.js'
import { FieldGroup } from './components/ui/field.js'
import { cn } from 'cn'
import { gridOf, SECTION } from './columns.js'
import { FieldIds, allHidden, FieldList, Unseen, useBrowserErrors, useConditions } from './fields.js'
import { refusedIn, useMessages } from './messages.js'
import { AskAndResend } from './confirm-identity.js'
import { Changed } from './changed.js'
import { Sole } from './sole.js'
import { showOnceIn } from './show-once.js'
import { AskBeforeLeaving } from './unsaved.js'
import type { UploadActions } from '../uploads.js'
import { FormFields, RecordKey } from './record-key.js'
import { Uploads } from './upload.js'
import { Steps, stepsOf } from './steps.js'
import { FormSummary } from './form-summary.js'
import { useBrowserCheck } from './browser-check.js'

/**
 * Every resource's create and edit form, drawn from its fields. Uncontrolled:
 * a value starts as its default, and a refused save keeps what was typed.
 * The controls are shadcn's, and each submits under its field's name - a
 * Select and a Switch through the hidden input base-ui renders for them.
 *
 * The browser checks each control first, against the constraints read from
 * the schema (required, min, maxlength, pattern, type="email"). Its own
 * bubble is replaced by its message in the field's FieldError, where the
 * server's refusals show too; with JavaScript off the bubble is what shows.
 * Then the schema itself, in `checks`, for what no attribute says - an
 * enum, a format, a multiple of - as a field is left and before a submit.
 *
 * With sections, each is a card of its own, the buttons under the last; a
 * field no section names is drawn in a card after them.
 */
export function ResourceForm(props: ResourceFormProps) {
  const [saves, setSaves] = useState(0)
  const typed = useRef(false)
  // The version too: with nothing typed, a save is of the record as it is now.
  const stored = JSON.stringify([props.values, props.version])
  const drawn = useRef(stored)

  // Drawn again from what is stored once a save lands on the same page. The
  // form resets itself then, but a list's rows, a number and an editor keep
  // state of their own, and would go back to what they opened with. What was
  // stored may arrive a moment after the reset, or be changed by one of the
  // record's actions: drawn again for that too, unless something has been
  // typed since.
  useEffect(() => {
    if (drawn.current === stored) return

    drawn.current = stored
    if (!typed.current) setSaves((count) => count + 1)
  }, [stored])

  return (
    <DrawnForm
      key={saves}
      {...props}
      onReset={() => {
        typed.current = false
        setSaves((count) => count + 1)
      }}
      onTyped={() => (typed.current = true)}
    />
  )
}

interface ResourceFormProps {
  action: (form: FormData) => Promise<unknown>
  fields: FieldSpec[]
  values: Record<string, unknown>
  /** The key of the record being edited, for a custom field; null on a create page. */
  record?: string | null
  /** What the record's version column held when the action was bound; absent where it has none. */
  version?: string
  /** For a control that uploads a file itself; null when the form has none. */
  uploads?: UploadActions | null
  sections?: FormSection[]
  /** The sections one at a time - the create page of a resource with `steps`, or settings with them. */
  steps?: StepsOption
  /** The fields checked with the server as they are left. */
  precognitive?: true | string[]
  /** What the browser checks before anything is sent. */
  checks?: BrowserChecks
  /** Above the buttons, worked out on the server as the form changes. */
  summary?: SummaryOf
  submit: string
  /** Submitting it cannot be undone: a destructive action's sheet. */
  destructive?: boolean
  /** Absent where the form is the page itself: a settings page. */
  cancel?: string
  unsavedChanges?: boolean
  /**
   * Drawn in a sheet: the fields without cards, Cancel closing it, and what
   * the save answered handed to onSuccess rather than a page to go to.
   */
  sheet?: { onCancel: () => void; onSuccess: (result: unknown) => void }
}

function DrawnForm({
  action,
  fields,
  values,
  record = null,
  version,
  uploads = null,
  sections,
  steps = false,
  precognitive,
  checks,
  summary,
  submit,
  destructive = false,
  cancel,
  unsavedChanges = false,
  sheet,
  onReset,
  onTyped,
}: ResourceFormProps & { onReset: () => void; onTyped: () => void }) {
  const ids = useId()
  // The page may be drawn again under what was typed - another tab's save, a
  // row's action - with an action bound to the record as it is now. This form
  // was filled from the record as it was, and is saved as that.
  const [opened] = useState(() => action)
  const form = useRef<HTMLFormElement>(null)
  const browser = useBrowserErrors(form)
  const states = useConditions(form, fields, values)
  const formFields = useMemo(() => ({ fields, values }), [fields, values])
  const messages = useMessages()
  const schema = useBrowserCheck(checks, form, fields)

  return (
    <RecordKey value={record}>
      <Uploads value={uploads}>
        <FormFields value={formFields}>
          <FieldIds value={`${ids}field-`}>
            <Form
              action={version === undefined ? action : opened}
              ref={form}
              onReset={onReset}
              onInput={onTyped}
              {...(schema ? { schema } : {})}
              {...(precognitive ? { precognitive } : {})}
              onSuccess={(result) => {
                showOnceIn(result)
                sheet?.onSuccess(result)
              }}
            >
              {({
                pending,
                error: server,
                formError: given,
                formRefusal,
                formRetryAfter,
                validate,
                validateInBrowser,
                validating,
              }) => {
                // The browser's message while the field is still wrong, else the server's.
                const error = (name: string) => browser[name] ?? server(name)
                const formError = refusedIn(messages, given, formRetryAfter)
                const leave = sheet ? (
                  <Button type="button" variant="outline" onClick={sheet.onCancel}>
                    {messages.cancel}
                  </Button>
                ) : cancel === undefined ? null : (
                  <LinkButton variant="outline" href={cancel as never}>
                    {messages.cancel}
                  </LinkButton>
                )
                const buttons = (
                  <>
                    {leave}
                    <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={pending}>
                      {pending ? messages.saving : submit}
                    </Button>
                  </>
                )
                const summed = summary && <FormSummary {...summary} messages={messages} />
                const asks = unsavedChanges && <AskBeforeLeaving />
                const refused = (
                  <>
                    <AskAndResend refusal={formRefusal} form={form} />
                    <Unseen fields={fields} states={states} error={error} />
                    {formError && (
                      <p role="alert" className="text-sm text-destructive">
                        {formError}
                      </p>
                    )}
                    {version !== undefined && <Changed refusal={formRefusal} form={form} />}
                  </>
                )

                if (sheet) {
                  return (
                    <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-4 pb-4">
                      <FieldGroup>
                        <FieldList fields={fields} values={values} error={error} states={states} />
                        {summed}
                        {refused}
                      </FieldGroup>
                      <div className="flex justify-end gap-2">{buttons}</div>
                    </div>
                  )
                }

                if (sections && sections.length > 0 && steps && !sheet) {
                  return (
                    <div className="flex flex-col gap-6">
                      <Steps
                        steps={stepsOf(groupsOf(sections, fields))}
                        hidden={states.hidden}
                        validate={
                          (typeof steps === 'object' && !steps.server ? validateInBrowser : validate) as (
                            ...fields: string[]
                          ) => Promise<boolean>
                        }
                        validating={validating}
                        pending={pending}
                        submit={submit}
                        busy={messages.saving}
                        cancel={leave}
                        after={
                          <>
                            {summed}
                            {refused}
                            {asks}
                          </>
                        }
                      >
                        {({ section, fields: held }) => (
                          // A step is open: collapsed is for the edit page's long form.
                          <Section section={section && { ...section, collapsed: false }} fields={held} erred={false}>
                            <FieldGroup className={gridOf(section?.columns ?? 'auto')}>
                              <FieldList
                                fields={held}
                                values={values}
                                error={error}
                                states={states}
                                columns={section?.columns ?? 'auto'}
                              />
                            </FieldGroup>
                          </Section>
                        )}
                      </Steps>
                    </div>
                  )
                }

                const beside = summary && (
                  <Card className="has-[[role=status]>div:only-child:empty]:hidden">
                    <CardContent>{summed}</CardContent>
                  </Card>
                )

                if (sections && sections.length > 0) {
                  const groups = groupsOf(sections, fields)
                  const drawn = ({ section, fields: held }: (typeof groups)[number], index: number) => (
                    <Section
                      key={section?.title ?? `rest-${index}`}
                      section={section}
                      fields={held}
                      hidden={allHidden(held, states)}
                      erred={held.some(
                        (field) =>
                          error(field.name) !== undefined || (field.group && error(field.group.name) !== undefined),
                      )}
                    >
                      <FieldGroup className={gridOf(section?.columns ?? 'auto')}>
                        <FieldList
                          fields={held}
                          values={values}
                          error={error}
                          states={states}
                          columns={section?.columns ?? 'auto'}
                        />
                      </FieldGroup>
                    </Section>
                  )
                  const aside = groups.filter(({ section }) => section?.aside)

                  return (
                    <div className="flex flex-col gap-6">
                      <Beside
                        sections={aside.some(({ fields: held }) => !allHidden(held, states))}
                        aside={
                          (aside.length > 0 || beside) && (
                            <>
                              {aside.map(drawn)}
                              {beside}
                            </>
                          )
                        }
                      >
                        {groups.filter(({ section }) => !section?.aside).map(drawn)}
                      </Beside>
                      {refused}
                      {asks}
                      <div className="flex justify-end gap-2">{buttons}</div>
                    </div>
                  )
                }

                return (
                  <Beside aside={beside}>
                    <Card>
                      <CardContent className={SECTION}>
                        <FieldGroup className={gridOf('auto')}>
                          <FieldList fields={fields} values={values} error={error} states={states} columns="auto" />
                        </FieldGroup>
                        <div className="mt-5 flex flex-col gap-5 empty:hidden">
                          {refused}
                          {asks}
                        </div>
                      </CardContent>
                      <CardFooter className="justify-end gap-2 border-t">{buttons}</CardFooter>
                    </Card>
                  </Beside>
                )
              }}
            </Form>
          </FieldIds>
        </FormFields>
      </Uploads>
    </RecordKey>
  )
}

/**
 * The fields each section holds, in the section's order, and a last group with
 * no heading for those none names. A name the form lacks - a field only the
 * create form has, on an edit page - is passed over.
 */
export function groupsOf(
  sections: FormSection[],
  fields: FieldSpec[],
): { section: FormSection | null; fields: FieldSpec[] }[] {
  // An object's name is all of its fields but the ones a section names themselves.
  const under = (name: string) =>
    fields.filter((field) => field.name === name || (field.group?.name === name && !named.has(field.name)))
  const named = new Set(sections.flatMap((section) => section.fields))
  const groups: { section: FormSection | null; fields: FieldSpec[] }[] = sections
    .map((section) => ({ section, fields: section.fields.flatMap(under) }))
    .filter((group) => group.fields.length > 0)
  const rest = fields.filter((field) => !named.has(field.name) && !(field.group && named.has(field.group.name)))

  return rest.length > 0 ? [...groups, { section: null, fields: rest }] : groups
}

/** The one field or object a section is of, where its title says the same as the label. */
function soleOf(title: string, fields: FieldSpec[]): string | null {
  const { group, name, label } = fields[0]!
  const one = group ?? { name, label }

  return one.label === title && fields.every((field) => (field.group?.name ?? field.name) === one.name)
    ? one.name
    : null
}

/**
 * A form's cards, and a narrower column beside them where the window has room -
 * under them where not. The column takes no room while there is nothing to see
 * in it: `sections` says whether one is showing, and a summary with nothing to
 * say yet is found by its being empty.
 */
function Beside({ aside, sections = false, children }: { aside?: ReactNode; sections?: boolean; children: ReactNode }) {
  return (
    <div className="@container/form">
      <div className="flex flex-col gap-6 @4xl/form:flex-row @4xl/form:items-start">
        <div className="flex min-w-0 flex-col gap-6 @4xl/form:flex-1">{children}</div>
        {aside && (
          <div
            data-slot="form-aside"
            className={cn(
              'flex flex-col gap-6 @4xl/form:sticky @4xl/form:top-6 @4xl/form:w-80 @4xl/form:shrink-0 @6xl/form:w-96',
              !sections && 'not-has-[[role=status]]:hidden has-[[role=status]>div:only-child:empty]:hidden',
            )}
          >
            {aside}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * One section's card: a heading, and closed until opened when it is collapsed -
 * open again the moment it holds a refusal. Out of sight while a condition
 * hides every field in it, and not unmounted: what was typed is there again.
 */
function Section({
  section,
  fields,
  erred,
  hidden = false,
  children,
}: {
  section: FormSection | null
  fields: FieldSpec[]
  erred: boolean
  hidden?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(!section?.collapsed)
  const out = hidden ? 'hidden' : undefined
  const header = section && (
    <CardHeader>
      <CardTitle className="flex items-center justify-between gap-2">
        {section.title}
        {section.collapsed && (
          <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
        )}
      </CardTitle>
      {section.description && <CardDescription>{section.description}</CardDescription>}
    </CardHeader>
  )
  const body = (
    <CardContent className={SECTION}>
      <Sole.Provider value={section && soleOf(section.title, fields)}>{children}</Sole.Provider>
    </CardContent>
  )

  if (!section?.collapsed) {
    return (
      <Card className={out}>
        {header}
        {body}
      </Card>
    )
  }

  // A closed section's controls are still sent: collapsed hides, it does not remove.
  return (
    <Card className={out}>
      <details
        open={open || erred}
        onToggle={(event) => setOpen(event.currentTarget.open)}
        className="group flex flex-col open:gap-6"
      >
        <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">{header}</summary>
        {body}
      </details>
    </Card>
  )
}
