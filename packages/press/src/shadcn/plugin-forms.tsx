'use client'

import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import Form from '@rsc-kit/core/form'
import { askToLeave } from '@rsc-kit/core/unsaved-changes'
import { Check, Copy } from 'lucide-react'
import { Button } from './components/ui/button.js'
import { Field, FieldDescription, FieldError, FieldLabel } from './components/ui/field.js'
import { Input } from './components/ui/input.js'
import { useMessages } from './messages.js'
import { told } from './refused.js'

const ActionConfirm = lazy(() => import('./action-confirm.js').then((module) => ({ default: module.ActionConfirm })))

/** A manifest url, sent for review. Its problems land under the field. */
export function ManifestForm({ action }: { action: (form: FormData) => Promise<unknown> }) {
  const messages = useMessages()

  return (
    <Form action={action}>
      {({ pending, error }) => (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <Field data-invalid={!!error('manifest') || undefined} className="flex-1">
            <FieldLabel htmlFor="plugin-manifest" className="sr-only">
              {messages.manifestUrl}
            </FieldLabel>
            <Input
              id="plugin-manifest"
              name="manifest"
              type="url"
              required
              placeholder="https://plugin.example.com/manifest.json"
              aria-invalid={!!error('manifest') || undefined}
            />
            {error('manifest') ? (
              <FieldError>{error('manifest')}</FieldError>
            ) : (
              <FieldDescription>{messages.manifestHelp}</FieldDescription>
            )}
          </Field>
          <Button type="submit" disabled={pending}>
            {pending ? messages.reading : messages.review}
          </Button>
        </div>
      )}
    </Form>
  )
}

/** A button that runs one action: install, uninstall, done. */
export function ActionButton({
  action,
  label,
  busy,
  variant = 'default',
  leaves = false,
  confirm,
}: {
  action: () => Promise<unknown>
  label: string
  busy: string
  variant?: 'default' | 'outline' | 'destructive' | 'ghost'
  /** Whether it goes to another page: a form with unsaved changes beside it asks first. */
  leaves?: boolean
  /**
   * Asked first, in a dialog. The dialog needs JavaScript, so until the page
   * has it the button is disabled: sent before then, it would run unasked.
   */
  confirm?: { title: string; description: string; cancel: string }
}) {
  const [ready, setReady] = useState(false)
  const [asking, setAsking] = useState(false)
  // The dialog stays mounted once asked for, so it can animate closed.
  const [asked, setAsked] = useState(false)
  const sending = useRef<HTMLFormElement | null>(null)

  useEffect(() => setReady(true), [])

  return (
    <Form action={action}>
      {({ pending, formError }) => (
        <>
          <Refusal said={formError} />
          <Button
            type="submit"
            variant={variant}
            size="sm"
            disabled={pending || (confirm !== undefined && !ready)}
            onClick={(event) => {
              const { form } = event.currentTarget as HTMLButtonElement

              if (!form || (!leaves && !confirm)) return

              event.preventDefault()

              if (confirm) {
                sending.current = form
                setAsked(true)
                setAsking(true)

                return
              }

              askToLeave(() => form.requestSubmit())
            }}
          >
            {pending ? busy : label}
          </Button>
          {confirm && asked && (
            <Suspense fallback={null}>
              <ActionConfirm
                open={asking}
                title={confirm.title}
                description={confirm.description}
                label={label}
                cancel={confirm.cancel}
                onCancel={() => setAsking(false)}
                onConfirm={() => {
                  setAsking(false)

                  const form = sending.current

                  if (form) (leaves ? askToLeave : (send: () => void) => send())(() => form.requestSubmit())
                }}
              />
            </Suspense>
          )}
        </>
      )}
    </Form>
  )
}

/** A button's form has nowhere to show a refusal, so it is a toast. */
function Refusal({ said }: { said: string | undefined }) {
  useEffect(() => void (said && told({ serverError: said })), [said])

  return null
}

/** The secret, shown once, with a copy button. */
export function SecretField({ secret, installation }: { secret: string; installation: string }) {
  const [copied, setCopied] = useState(false)
  const messages = useMessages()

  return (
    <div className="grid gap-2 text-sm">
      <div className="grid gap-1">
        <span className="text-muted-foreground">{messages.installation}</span>
        <code className="rounded-md bg-muted px-2 py-1 font-mono text-xs break-all">{installation}</code>
      </div>
      <div className="grid gap-1">
        <span className="text-muted-foreground">{messages.secret}</span>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 rounded-md bg-muted px-2 py-1 font-mono text-xs break-all">{secret}</code>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={messages.copySecret}
            onClick={() =>
              void navigator.clipboard.writeText(secret).then(() => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              })
            }
          >
            {copied ? <Check /> : <Copy />}
          </Button>
        </div>
      </div>
    </div>
  )
}
