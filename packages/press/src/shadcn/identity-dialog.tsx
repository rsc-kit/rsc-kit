'use client'

import { useState } from 'react'
import Form from '@rsc-kit/core/form'
import { Fingerprint } from 'lucide-react'
import type { ConfirmIdentityProps } from '../admin/theme.js'
import type { IdentityWays } from '../auth/contract.js'
import { CodeField, passkeyCeremony, Refused, TextField } from './auth.js'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './components/ui/alert-dialog.js'
import { Button } from './components/ui/button.js'
import { FieldGroup } from './components/ui/field.js'
import { refusedIn, useMessages } from './messages.js'

/**
 * "Confirm it's you": a code where they have two-factor on, else their
 * password, or a passkey - and signing in again for one with none of them.
 */
export function IdentityDialog({
  open,
  ways,
  action,
  passkey,
  signIn,
  onAnswer,
  onClosed,
}: ConfirmIdentityProps & {
  open: boolean
  ways: IdentityWays
  onAnswer: (confirmed: boolean) => void
  onClosed: () => void
}) {
  const messages = useMessages()
  const [recovery, setRecovery] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | undefined>()

  const keyed = ways.passkey ? passkey : undefined
  const typed = ways.code || ways.password
  const method = ways.code ? (recovery ? 'recovery' : 'totp') : 'password'

  function usePasskey() {
    if (!keyed) return

    setBusy(true)
    setRefused(undefined)
    void passkeyCeremony(keyed, messages, messages.passkeyNotConfirmed).then((said) => {
      setBusy(false)
      setRefused(said)
      if (said === undefined) onAnswer(true)
    })
  }

  const description = typed
    ? method === 'totp'
      ? messages.twoFactorDescription
      : method === 'recovery'
        ? messages.recoveryDescription
        : messages.identityWithPassword
    : keyed
      ? messages.identityWithPasskey
      : signIn
        ? messages.identityWithSignIn
        : messages.identityNeeded

  const cancel = <AlertDialogCancel type="button">{messages.cancel}</AlertDialogCancel>
  const withPasskey = keyed && (
    <Button type="button" variant={typed ? 'outline' : 'default'} disabled={busy} onClick={usePasskey}>
      <Fingerprint data-icon="inline-start" />
      {messages.usePasskey}
    </Button>
  )

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => !next && onAnswer(false)}
      onOpenChangeComplete={(next) => !next && onClosed()}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{messages.identityTitle}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {typed ? (
          <Form action={action} onSuccess={() => onAnswer(true)}>
            {({ pending, error, formError, formRetryAfter }) => (
              <FieldGroup>
                <input type="hidden" name="method" value={method} />
                {method === 'totp' ? (
                  <CodeField label={messages.code} error={error} />
                ) : method === 'recovery' ? (
                  <TextField name="code" label={messages.recoveryCode} autoComplete="off" error={error} />
                ) : (
                  <TextField
                    name="password"
                    type="password"
                    label={messages.currentPassword}
                    autoComplete="current-password"
                    show={messages.showPassword}
                    error={error}
                  />
                )}
                <Refused said={refusedIn(messages, formError, formRetryAfter) ?? refused} />
                {ways.code && (
                  <button
                    type="button"
                    className="justify-self-start text-left text-sm underline-offset-4 hover:underline"
                    onClick={() => setRecovery(!recovery)}
                  >
                    {recovery ? messages.useAuthenticator : messages.useRecoveryCode}
                  </button>
                )}
                {withPasskey}
                <AlertDialogFooter>
                  {cancel}
                  <Button type="submit" disabled={pending || busy}>
                    {pending ? messages.identityConfirming : messages.identityConfirm}
                  </Button>
                </AlertDialogFooter>
              </FieldGroup>
            )}
          </Form>
        ) : keyed ? (
          <>
            <Refused said={refused} />
            <AlertDialogFooter>
              {cancel}
              {withPasskey}
            </AlertDialogFooter>
          </>
        ) : (
          <SignInAgain signIn={signIn} label={messages.signIn} cancel={cancel} />
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}

function SignInAgain({
  signIn,
  label,
  cancel,
}: {
  signIn: ConfirmIdentityProps['signIn']
  label: string
  cancel: React.ReactNode
}) {
  if (!signIn) return <AlertDialogFooter>{cancel}</AlertDialogFooter>

  return (
    <Form action={signIn}>
      {({ pending, formError }) => (
        <div className="grid gap-4">
          <input type="hidden" name="to" value={window.location.pathname + window.location.search} />
          <Refused said={formError} />
          <AlertDialogFooter>
            {cancel}
            <Button type="submit" disabled={pending}>
              {label}
            </Button>
          </AlertDialogFooter>
        </div>
      )}
    </Form>
  )
}
