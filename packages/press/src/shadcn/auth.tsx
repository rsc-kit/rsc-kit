'use client'

// The sign-in pages, drawn with shadcn/ui. Every form posts to a server
// action and works before the page's JavaScript has loaded; a passkey is the
// one thing that needs the browser, and its ceremony is loaded when clicked.

import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import Form from '@rsc-kit/core/form'
import Link from '@rsc-kit/core/Link'
import { Fingerprint, KeyRound, MonitorSmartphone, Trash2, UserRound } from 'lucide-react'
import type {
  PasskeyAnswer,
  PasswordResetProps,
  ProfileProps,
  ProviderButton,
  SecurityProps,
  SignInPageProps,
  SignInProps,
  SignUpProps,
  TwoFactorChallengeProps,
} from '../admin/theme.js'
import { english, format } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'
import { Badge } from './components/ui/badge.js'
import { Button } from './components/ui/button.js'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './components/ui/card.js'
import { CodeInput } from './components/ui/code-input.js'
import { Checkbox } from './components/ui/checkbox.js'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSeparator } from './components/ui/field.js'
import { Input } from './components/ui/input.js'
import { PasswordInput } from './components/ui/password-input.js'
import { refusedIn } from './messages.js'
import { told, useRun } from './refused.js'

type Posted = (form: FormData) => Promise<unknown>
type ErrorOf = (name: string) => string | undefined

/** A labelled input, its error under it. A password is Base UI's Password Field, with its eye labelled `show`. */
export function TextField({
  name,
  label,
  type = 'text',
  error,
  autoComplete,
  hint,
  aside,
  placeholder,
  show,
  value,
  readOnly,
}: {
  name: string
  label: string
  type?: string
  error: ErrorOf
  autoComplete?: string
  hint?: ReactNode
  aside?: ReactNode
  placeholder?: string
  show?: string
  value?: string | undefined
  readOnly?: boolean
}) {
  const id = useId()
  const said = error(name)
  const control = {
    id,
    name,
    required: true,
    ...(autoComplete ? { autoComplete } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(value === undefined ? {} : { defaultValue: value }),
    ...(readOnly ? { readOnly } : {}),
    'aria-invalid': !!said || undefined,
  }

  return (
    <Field data-invalid={!!said || undefined}>
      <div className="flex items-center justify-between gap-2">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {aside}
      </div>
      {type === 'password' ? (
        <PasswordInput {...control} toggleLabel={show ?? english.showPassword} />
      ) : (
        <Input {...control} type={type} />
      )}
      {said ? <FieldError>{said}</FieldError> : hint && <FieldDescription>{hint}</FieldDescription>}
    </Field>
  )
}

/** An authenticator app's code: six digits, a box each. */
export function CodeField({ label, error, hint }: { label: string; error: ErrorOf; hint?: string }) {
  const id = useId()
  const said = error('code')

  return (
    <Field data-invalid={!!said || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <CodeInput id={id} name="code" length={6} label={label} aria-invalid={said ? true : undefined} />
      {said ? <FieldError>{said}</FieldError> : hint && <FieldDescription>{hint}</FieldDescription>}
    </Field>
  )
}

/**
 * A checkbox the form posts as on, or not at all: Base UI's, whose hidden
 * input carries the name and is left out of the form while unticked.
 */
function Tick({ name, label }: { name: string; label: string }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox name={name} value="on" />
      {label}
    </label>
  )
}

/** What a form was refused with as a whole: a rate limit, a passkey that would not do. */
export function Refused({ said }: { said: string | undefined }) {
  return said ? (
    <p role="alert" className="text-sm text-destructive">
      {said}
    </p>
  ) : null
}

function Hidden({ name, value }: { name: string; value: string | null | undefined }) {
  return value ? <input type="hidden" name={name} value={value} /> : null
}

/** A sign-in page: its heading and its form in one card. */
export function SignInPage({ title, description, children }: SignInPageProps) {
  return (
    <Card className="mx-auto w-full max-w-md overflow-visible py-8 shadow-lg shadow-black/5 dark:shadow-black/20">
      <CardHeader className="gap-1.5 text-center sm:px-8">
        <CardTitle className="text-2xl font-bold tracking-tight" role="heading" aria-level={1}>
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="sm:px-8">{children}</CardContent>
    </Card>
  )
}

function Stack({ children }: { children: ReactNode }) {
  return <div className="grid gap-6">{children}</div>
}

/** The line between the buttons and the form, on the card's colour. */
function Or({ children }: { children: ReactNode }) {
  return <FieldSeparator className="*:data-[slot=field-separator-content]:bg-card">{children}</FieldSeparator>
}

/** A way in, marked at its corner when it is the one this browser used last. */
function WayIn({ last, messages, children }: { last: boolean; messages: Messages; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      {last && (
        <Badge variant="outline" className="pointer-events-none absolute -top-2.5 -right-2 bg-card shadow-sm">
          {messages.lastUsed}
        </Badge>
      )}
    </div>
  )
}

/** A button per OAuth provider, each its own form: the action sends the visitor to the provider. */
function Providers({
  providers,
  to,
  lastUsed,
  messages,
}: {
  providers: ProviderButton[]
  to: string | null
  lastUsed?: string | undefined
  messages: Messages
}) {
  return (
    <div className="grid gap-3">
      {providers.map((provider) => (
        <Form key={provider.id} action={provider.action}>
          {({ pending }) => (
            <>
              <Hidden name="to" value={to} />
              <WayIn last={lastUsed === provider.id} messages={messages}>
                <Button type="submit" variant="outline" className="w-full" disabled={pending}>
                  {provider.icon}
                  {provider.label}
                </Button>
              </WayIn>
            </>
          )}
        </Form>
      ))}
    </div>
  )
}

/** The browser's part of a passkey: asked for when the button is pressed, so it is not in the page's bundle. */
const ceremony = () => import('./webauthn.js')

/**
 * The browser's ceremony with a passkey the visitor has, and what the server
 * made of it: what went wrong - `failed`, where the browser gives no reason -
 * or nothing.
 */
export async function passkeyCeremony(
  passkey: { options: () => Promise<unknown>; verify: (answer: PasskeyAnswer) => Promise<unknown> },
  messages: Messages,
  failed: string,
  to?: string | null,
): Promise<string | undefined> {
  try {
    const { supported, sign } = await ceremony()

    if (!supported()) return messages.passkeysUnsupported

    const options = (await passkey.options()) as { data?: unknown; serverError?: string }

    if (options.serverError || !options.data) return options.serverError ?? failed

    const answer: PasskeyAnswer = { response: await sign(options.data), ...(to === undefined ? {} : { to }) }
    const result = (await passkey.verify(answer)) as { serverError?: string } | undefined

    return result?.serverError
  } catch {
    // Cancelled, timed out, or no passkey for this site: the browser says which, and nothing here can.
    return failed
  }
}

/** The passkey button: the challenge from the server, the browser's ceremony, the answer back. */
function PasskeyButton({
  passkey,
  to,
  last,
  messages,
}: {
  passkey: NonNullable<SignInProps['passkey']>
  to: string | null
  last: boolean
  messages: Messages
}) {
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | undefined>()

  function signIn() {
    setBusy(true)
    setRefused(undefined)
    // Signed in, it redirects away.
    void passkeyCeremony(passkey, messages, messages.passkeyFailed, to).then((said) => {
      setRefused(said)
      setBusy(false)
    })
  }

  return (
    <div className="grid gap-2">
      <WayIn last={last} messages={messages}>
        <Button type="button" variant="outline" className="w-full" disabled={busy} onClick={signIn}>
          <Fingerprint />
          {messages.signInWithPasskey}
        </Button>
      </WayIn>
      <Refused said={refused} />
    </div>
  )
}

export function SignIn({ to, error, password, register, passkey, providers = [], lastUsed, messages }: SignInProps) {
  const others = passkey !== undefined || providers.length > 0

  return (
    <Stack>
      <Refused said={error} />
      {others && (
        <div className="grid gap-3">
          {passkey && <PasskeyButton passkey={passkey} to={to} last={lastUsed === 'passkey'} messages={messages} />}
          {providers.length > 0 && <Providers providers={providers} to={to} lastUsed={lastUsed} messages={messages} />}
        </div>
      )}
      {password && others && <Or>{messages.orContinueWith}</Or>}
      {password && (
        <Form action={password.action}>
          {({ pending, error, formError, formRetryAfter }) => (
            <FieldGroup>
              <Hidden name="to" value={to} />
              <TextField
                name="email"
                type="email"
                label={messages.email}
                placeholder={messages.emailPlaceholder}
                autoComplete="username webauthn"
                error={error}
              />
              <TextField
                name="password"
                type="password"
                show={messages.showPassword}
                label={messages.password}
                placeholder={messages.passwordPlaceholder}
                autoComplete="current-password"
                error={error}
                aside={
                  password.forgot && (
                    <Link
                      href={password.forgot as never}
                      className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    >
                      {messages.forgotPassword}
                    </Link>
                  )
                }
              />
              <Tick name="remember" label={messages.rememberMe} />
              <Refused said={refusedIn(messages, formError, formRetryAfter)} />
              <WayIn last={lastUsed === 'password'} messages={messages}>
                <Button type="submit" className="w-full" disabled={pending}>
                  {pending ? messages.signingIn : messages.signIn}
                </Button>
              </WayIn>
            </FieldGroup>
          )}
        </Form>
      )}
      {register && (
        <p className="text-center text-sm text-muted-foreground">
          {messages.noAccount}{' '}
          <Link href={register as never} className="text-foreground underline underline-offset-4">
            {messages.signUp}
          </Link>
        </p>
      )}
    </Stack>
  )
}

export function TwoFactorChallenge({ to, action, restart, messages }: TwoFactorChallengeProps) {
  const [recovery, setRecovery] = useState(false)

  return (
    <Stack>
      <Form action={action}>
        {({ pending, error, formError, formRetryAfter }) => (
          <FieldGroup>
            <Hidden name="to" value={to} />
            <input type="hidden" name="method" value={recovery ? 'recovery' : 'totp'} />
            {recovery ? (
              <TextField
                name="code"
                label={messages.recoveryCode}
                autoComplete="off"
                error={error}
                hint={messages.recoveryDescription}
              />
            ) : (
              <CodeField label={messages.code} error={error} hint={messages.twoFactorDescription} />
            )}
            <Tick name="trust" label={messages.trustDevice} />
            <Refused said={refusedIn(messages, formError, formRetryAfter)} />
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? messages.verifying : messages.verify}
            </Button>
          </FieldGroup>
        )}
      </Form>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <button type="button" className="underline-offset-4 hover:underline" onClick={() => setRecovery(!recovery)}>
          {recovery ? messages.useAuthenticator : messages.useRecoveryCode}
        </button>
        <Link href={restart as never} className="text-muted-foreground underline-offset-4 hover:underline">
          {messages.backToSignIn}
        </Link>
      </div>
    </Stack>
  )
}

export function SignUp({ to, action, login, providers = [], messages }: SignUpProps) {
  return (
    <Stack>
      {providers.length > 0 && (
        <>
          <Providers providers={providers} to={to} messages={messages} />
          <Or>{messages.orContinueWith}</Or>
        </>
      )}
      <Form action={action}>
        {({ pending, error, formError, formRetryAfter }) => (
          <FieldGroup>
            <Hidden name="to" value={to} />
            <TextField name="name" label={messages.name} autoComplete="name" error={error} />
            <TextField
              name="email"
              type="email"
              label={messages.email}
              placeholder={messages.emailPlaceholder}
              autoComplete="email"
              error={error}
            />
            <TextField
              name="password"
              type="password"
              show={messages.showPassword}
              label={messages.password}
              autoComplete="new-password"
              error={error}
            />
            <TextField
              name="confirm"
              type="password"
              show={messages.showPassword}
              label={messages.confirmPassword}
              autoComplete="new-password"
              error={error}
            />
            <Refused said={refusedIn(messages, formError, formRetryAfter)} />
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? messages.registering : messages.registerSubmit}
            </Button>
          </FieldGroup>
        )}
      </Form>
      <p className="text-center text-sm text-muted-foreground">
        {messages.haveAccount}{' '}
        <Link href={login as never} className="text-foreground underline underline-offset-4">
          {messages.signIn}
        </Link>
      </p>
    </Stack>
  )
}

export function PasswordReset({ token, action, login, messages }: PasswordResetProps) {
  return (
    <Stack>
      <Form action={action}>
        {({ pending, error, formError, formRetryAfter }) => (
          <FieldGroup>
            {token ? (
              <>
                <input type="hidden" name="token" value={token} />
                <TextField
                  name="password"
                  type="password"
                  show={messages.showPassword}
                  label={messages.newPassword}
                  autoComplete="new-password"
                  error={error}
                />
                <TextField
                  name="confirm"
                  type="password"
                  show={messages.showPassword}
                  label={messages.confirmPassword}
                  autoComplete="new-password"
                  error={error}
                />
              </>
            ) : (
              <TextField
                name="email"
                type="email"
                label={messages.email}
                placeholder={messages.emailPlaceholder}
                autoComplete="email"
                error={error}
              />
            )}
            <Refused said={refusedIn(messages, formError, formRetryAfter)} />
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? messages.sending : token ? messages.resetPasswordSubmit : messages.sendResetLink}
            </Button>
          </FieldGroup>
        )}
      </Form>
      <Link
        href={login as never}
        className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        {messages.backToSignIn}
      </Link>
    </Stack>
  )
}

/** A password, sent to one action: turning two-factor on or off. */
function PasswordAction({
  action,
  label,
  busy,
  variant = 'default',
  messages,
  onSuccess,
}: {
  action: Posted
  label: string
  busy: string
  variant?: 'default' | 'destructive'
  messages: Messages
  onSuccess?: (result: unknown) => void
}) {
  return (
    <Form action={action} {...(onSuccess ? { onSuccess } : {})}>
      {({ pending, error, formError }) => (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <TextField
              name="password"
              type="password"
              show={messages.showPassword}
              label={messages.currentPassword}
              autoComplete="current-password"
              error={error}
            />
          </div>
          <Button type="submit" variant={variant} disabled={pending}>
            {pending ? busy : label}
          </Button>
          <Refused said={formError} />
        </div>
      )}
    </Form>
  )
}

type Enrolment = { uri: string; secret: string; recoveryCodes: string[] }

function TwoFactorCard({
  twoFactor,
  messages,
}: {
  twoFactor: NonNullable<SecurityProps['twoFactor']>
  messages: Messages
}) {
  const [enrolling, setEnrolling] = useState<Enrolment | null>(null)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-4" />
          {messages.twoFactorTitle}
        </CardTitle>
        <CardDescription>{twoFactor.enabled ? messages.twoFactorIsOn : messages.twoFactorIsOff}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        {twoFactor.enabled ? (
          <PasswordAction
            action={twoFactor.disable}
            label={messages.turnOff}
            busy={messages.saving}
            variant="destructive"
            messages={messages}
          />
        ) : enrolling ? (
          <div className="grid gap-6">
            <div className="grid gap-2 text-sm">
              <p>{messages.scanSetup}</p>
              <a href={enrolling.uri} className="w-fit underline underline-offset-4">
                {messages.openInApp}
              </a>
              <span className="text-muted-foreground">{messages.setupKey}</span>
              <code className="w-fit rounded-md bg-muted px-2 py-1 font-mono text-xs break-all">
                {enrolling.secret}
              </code>
            </div>
            <div className="grid gap-2 text-sm">
              <span className="font-medium">{messages.recoveryCodes}</span>
              <p className="text-muted-foreground">{messages.recoveryCodesHelp}</p>
              <ul className="grid grid-cols-2 gap-1 rounded-md bg-muted p-3 font-mono text-xs">
                {enrolling.recoveryCodes.map((code) => (
                  <li key={code}>{code}</li>
                ))}
              </ul>
            </div>
            <Form action={twoFactor.confirm}>
              {({ pending, error }) => (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <CodeField label={messages.code} error={error} hint={messages.confirmSetup} />
                  </div>
                  <Button type="submit" disabled={pending}>
                    {pending ? messages.verifying : messages.verify}
                  </Button>
                </div>
              )}
            </Form>
          </div>
        ) : (
          <PasswordAction
            action={twoFactor.enable}
            label={messages.turnOn}
            busy={messages.saving}
            messages={messages}
            onSuccess={(result) => setEnrolling(dataOf(result))}
          />
        )}
      </CardContent>
    </Card>
  )
}

/** What an action answered: its data, whether the form hands the result or the data. */
function dataOf(result: unknown): Enrolment | null {
  const answer = result as { data?: Enrolment } & Partial<Enrolment>

  return answer?.data ?? (answer?.uri ? (answer as Enrolment) : null)
}

function PasskeysCard({
  passkeys,
  messages,
}: {
  passkeys: NonNullable<SecurityProps['passkeys']>
  messages: Messages
}) {
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | undefined>()

  async function ceremonyOf(): Promise<string | undefined> {
    const { supported, create } = await ceremony()

    if (!supported()) return messages.passkeysUnsupported

    const options = (await passkeys.options()) as { data?: unknown; serverError?: string }

    if (options.serverError || !options.data) return options.serverError ?? messages.passkeyNotAdded

    const result = (await passkeys.add({ response: await create(options.data) })) as
      { serverError?: string } | undefined

    return result?.serverError
  }

  function add() {
    setBusy(true)
    setRefused(undefined)
    void ceremonyOf()
      .catch(() => messages.passkeyNotAdded)
      .then((said) => {
        setRefused(said)
        setBusy(false)
      })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Fingerprint className="size-4" />
          {messages.passkeys}
        </CardTitle>
        <CardDescription>{messages.passkeysDescription}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {passkeys.list.length === 0 ? (
          <p className="text-sm text-muted-foreground">{messages.noPasskeys}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {passkeys.list.map((passkey) => (
              <li key={passkey.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="grid">
                  <span className="font-medium">{passkey.name}</span>
                  {passkey.createdAt && (
                    <span className="text-xs text-muted-foreground">
                      {new Date(passkey.createdAt).toLocaleDateString(messages.locale)}
                    </span>
                  )}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void passkeys.remove(passkey.id).then(told)}
                >
                  <Trash2 />
                  {messages.remove}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-2">
          <Button type="button" variant="outline" className="w-fit" disabled={busy} onClick={add}>
            {busy ? messages.adding : messages.addPasskey}
          </Button>
          <Refused said={refused} />
        </div>
      </CardContent>
    </Card>
  )
}

export function Security({ twoFactor, passkeys, messages }: SecurityProps) {
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2 xl:*:only:col-span-2">
      {twoFactor && <TwoFactorCard twoFactor={twoFactor} messages={messages} />}
      {passkeys && <PasskeysCard passkeys={passkeys} messages={messages} />}
    </div>
  )
}

/** The visitor's own name and email, and their password in a card and a form of its own. */
export function Profile({ user, save, email, password, devices, messages }: ProfileProps) {
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2 xl:*:only:col-span-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserRound className="size-4" />
            {messages.profileDetails}
          </CardTitle>
          <CardDescription>{messages.profileDetailsDescription}</CardDescription>
        </CardHeader>
        <CardContent>
          <Form action={save}>
            {({ pending, error, formError, formRetryAfter }) => (
              <FieldGroup>
                <TextField name="name" label={messages.name} autoComplete="name" value={user.name} error={error} />
                <TextField
                  name="email"
                  type="email"
                  label={messages.email}
                  autoComplete="email"
                  value={user.email ?? ''}
                  error={error}
                  {...(email ? {} : { readOnly: true, hint: messages.emailNotYours })}
                />
                <Refused said={refusedIn(messages, formError, formRetryAfter)} />
                <Button type="submit" className="w-fit" disabled={pending}>
                  {pending ? messages.saving : messages.saveChanges}
                </Button>
              </FieldGroup>
            )}
          </Form>
        </CardContent>
      </Card>
      {password && <PasswordCard action={password} email={user.email} messages={messages} />}
      {devices && <DevicesCard devices={devices} messages={messages} />}
    </div>
  )
}

function DevicesCard({ devices, messages }: { devices: NonNullable<ProfileProps['devices']>; messages: Messages }) {
  const [busy, run] = useRun()
  const others = devices.list.some((device) => !device.current)

  return (
    <Card className="xl:col-span-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MonitorSmartphone className="size-4" />
          {messages.devices}
        </CardTitle>
        <CardDescription>{messages.devicesDescription}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ul className="max-h-96 divide-y overflow-y-auto rounded-md border">
          {devices.list.map((device) => (
            <li key={device.id} className="flex min-h-13 items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="grid">
                <span className="font-medium">{device.name}</span>
                {device.lastUsed && (
                  <span className="text-xs text-muted-foreground">
                    {format(messages.lastUsedOn, { date: device.lastUsed })}
                  </span>
                )}
              </span>
              {device.current ? (
                <Badge variant="secondary">{messages.thisDevice}</Badge>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  aria-label={format(messages.signOutDevice, { device: device.name })}
                  onClick={() =>
                    run(
                      () => devices.signOut(device.id),
                      () => {},
                    )
                  }
                >
                  {messages.signOut}
                </Button>
              )}
            </li>
          ))}
        </ul>
        {others && (
          <Button
            type="button"
            variant="outline"
            className="w-fit"
            disabled={busy}
            onClick={() =>
              run(
                () => devices.signOutOthers(),
                () => {},
              )
            }
          >
            {messages.signOutOthers}
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

function PasswordCard({ action, email, messages }: { action: Posted; email: string | undefined; messages: Messages }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-4" />
          {messages.changePassword}
        </CardTitle>
        <CardDescription>{messages.changePasswordDescription}</CardDescription>
      </CardHeader>
      <CardContent>
        <Form action={action}>
          {({ pending, error, formError, formRetryAfter }) => (
            <FieldGroup>
              {/* Whose password it is, for a password manager to update the right one. */}
              {email && <input type="text" autoComplete="username" value={email} readOnly hidden />}
              <TextField
                name="password"
                type="password"
                show={messages.showPassword}
                label={messages.currentPassword}
                autoComplete="current-password"
                error={error}
              />
              <TextField
                name="newPassword"
                type="password"
                show={messages.showPassword}
                label={messages.newPassword}
                autoComplete="new-password"
                error={error}
              />
              <TextField
                name="confirm"
                type="password"
                show={messages.showPassword}
                label={messages.confirmPassword}
                autoComplete="new-password"
                error={error}
              />
              <Refused said={refusedIn(messages, formError, formRetryAfter)} />
              <Button type="submit" className="w-fit" disabled={pending}>
                {pending ? messages.saving : messages.changePassword}
              </Button>
            </FieldGroup>
          )}
        </Form>
      </CardContent>
    </Card>
  )
}
