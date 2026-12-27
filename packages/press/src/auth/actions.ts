'use server'

// The sign-in pages' actions, and the security and profile pages'. Each asks the app's
// betterAuth() instance and says what it answered in the panel's words.
//
// The sign-in actions are public - nobody is signed in yet - and bound to the
// login page's path, which names the panel. The other two pages' are the
// panel's own: its authorize, signed in included, runs first on every call.

import { fieldErrors, formData, refuse } from '@rsc-kit/core/action'
import { flash } from '@rsc-kit/core/flash'
import { redirect } from '@rsc-kit/core/redirect'
import { requestClientIp } from '@rsc-kit/core/request'
import { revalidate } from '@rsc-kit/core/revalidate'
import type { StandardSchemaV1 } from '@rsc-kit/core/standardSchema'
import { args, pressAction } from '../actionClient.js'
import { format } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'
import { notAllowed, panelAt, signInAt } from '../admin/registry.js'
import type { PanelHandle, PanelVisit } from '../admin/registry.js'
import { refused } from './contract.js'
import type { Attempt, AuthError, Done, SignInLimit, SignInSetup, Refused } from './contract.js'
import { afterRegisterOf, landingOf, safeReturn, withTo } from './session.js'

type SignIn = PanelHandle & { auth: SignInSetup }

/** The panel's words: the login pages are outside it, so with no params. */
const wordsOf = (panel: SignIn): Promise<Messages> => panel.messages({})

/** A field of the form, as text. */
const text = (form: FormData, name: string): string => {
  const value = form.get(name)

  return typeof value === 'string' ? value : ''
}

/** Each refusal in the panel's words, and the field it is said under - none for one about the whole form. */
const SAID: Record<AuthError, [keyof Messages, string | null]> = {
  'wrong-credentials': ['wrongCredentials', 'email'],
  'email-not-verified': ['emailNotVerified', 'email'],
  banned: ['accountSuspended', 'email'],
  'email-taken': ['emailTaken', 'email'],
  'invalid-email': ['invalidEmail', 'email'],
  'password-too-short': ['passwordTooShort', 'password'],
  'password-too-long': ['passwordTooLong', 'password'],
  'wrong-password': ['wrongCredentials', 'password'],
  'invalid-token': ['resetLinkInvalid', 'password'],
  'wrong-code': ['wrongCode', 'code'],
  expired: ['twoFactorExpired', null],
  'passkey-failed': ['passkeyFailed', null],
  'sign-in-again': ['signInAgain', null],
}

/** A refusal, said: under its field, or over the whole form. */
function say(messages: Messages, answer: Refused, instead?: keyof Messages): never {
  const [key, field] = SAID[answer.error] ?? (['wrongCredentials', null] as const)
  const message = messages[instead ?? key]

  if (field) fieldErrors({ [field]: message })

  refuse(message, undefined, { status: answer.error === 'sign-in-again' ? 403 : 422 })
}

/** Refused with 429 when the app's limit says this attempt must wait. */
async function limited(panel: SignIn, attempt: Omit<Attempt, 'ip'>): Promise<Attempt> {
  const asked: Attempt = { ...attempt, ip: requestClientIp() }
  const seconds = (await panel.auth.limit?.attempt(asked)) ?? 0

  if (seconds > 0)
    refuse(format((await wordsOf(panel)).tooManyAttempts, { seconds: Math.ceil(seconds) }), undefined, {
      status: 429,
      retryAfter: Math.ceil(seconds),
    })

  return asked
}

/** The panel that signs in at the login path an action was bound to. */
const signingIn = pressAction.public().use(async ({ args: bound, next }) => {
  const login = (bound as unknown[] | undefined)?.[0]

  if (typeof login !== 'string') notAllowed('[press] not allowed')

  return next({ ctx: { panel: signInAt(login) } })
})

/** Where the form says to go after: a path on this site, or the panel. */
const toOf = (panel: SignIn, form: FormData) => safeReturn(form.get('to')) ?? landingOf(panel)

/**
 * Email and password. Wrong ones are a field error under the email; a user
 * with two-factor is sent to the login page's code step.
 */
export const signInWithPassword = signingIn
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [login], input: form, ctx: { panel } }) => {
    const signIn = panel.auth.signIn

    if (!signIn) notAllowed('[press] not allowed')

    const messages = await wordsOf(panel)
    const email = text(form, 'email').trim().toLowerCase()
    const password = text(form, 'password')

    if (!email || !password)
      fieldErrors({
        ...(email ? {} : { email: messages.required }),
        ...(password ? {} : { password: messages.required }),
      })

    const attempt = await limited(panel, { kind: 'sign-in', email })
    const answer = await signIn({ email, password, remember: form.get('remember') !== null })

    if (refused(answer)) say(messages, answer)

    const to = safeReturn(form.get('to'))

    if (answer && 'twoFactor' in answer) {
      if (!panel.auth.twoFactor)
        throw new Error(`[press] auth's signIn asked for a second factor, and the panel's auth has no twoFactor`)

      redirect(withTo(login, to, { step: 'two-factor' }) as never)
    }

    await panel.auth.limit?.succeeded?.(attempt)
    redirect((to ?? landingOf(panel)) as never)
  })

/** The second step: a code from the authenticator app, or a recovery code. */
export const verifyTwoFactor = signingIn
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [login], input: form, ctx: { panel } }) => {
    const twoFactor = panel.auth.twoFactor

    if (!twoFactor) notAllowed('[press] not allowed')

    const messages = await wordsOf(panel)
    const code = text(form, 'code').replace(/\s+/g, '')

    if (!code) fieldErrors({ code: messages.required })

    const attempt = await limited(panel, { kind: 'two-factor', email: null })
    const answer = await twoFactor.verify({
      code,
      recovery: form.get('method') === 'recovery',
      trust: form.get('trust') !== null,
    })

    if (refused(answer)) {
      // The sign-in it finishes is gone or used up: the visitor starts again.
      if (answer.error === 'expired') {
        await flash(messages.twoFactorExpired, 'error')
        redirect(withTo(login, safeReturn(form.get('to'))) as never)
      }

      say(messages, answer)
    }

    await panel.auth.limit?.succeeded?.(attempt)
    redirect(toOf(panel, form) as never)
  })

/** An OAuth provider: the visitor is sent to the url the auth answers, and comes back signed in. */
export const signInWithProvider = signingIn
  .args(args('string', 'string'))
  .input(formData)
  .handler(async ({ args: [login, provider], input: form, ctx: { panel } }) => {
    const oauth = panel.auth.oauth

    if (!oauth?.providers.some((each) => each.id === provider)) notAllowed('[press] not allowed')

    const to = safeReturn(form.get('to'))

    // A new account goes where the visitor was going too, as one made on the sign-up page does.
    redirect(
      (await oauth.start(provider, {
        to: to ?? landingOf(panel),
        newUser: to ?? afterRegisterOf(panel),
        error: withTo(login, to),
      })) as never,
    )
  })

/** The challenge a passkey signs, for the browser's ceremony. */
export const passkeySignInOptions = signingIn.args(args('string')).handler(async ({ ctx: { panel } }) => {
  if (!panel.auth.passkeys) notAllowed('[press] not allowed')

  return panel.auth.passkeys.signInOptions()
})

/** What a passkey ceremony sends back: the browser's answer, and where to go after. */
type Ceremony = { response: Record<string, unknown>; to: string | null; name: string | null }
const ceremony: StandardSchemaV1<Partial<Ceremony> & Pick<Ceremony, 'response'>, Ceremony> = {
  '~standard': {
    version: 1,
    vendor: 'press',
    validate: (value) => {
      const {
        response,
        to = null,
        name = null,
      } = (typeof value === 'object' && value !== null ? value : {}) as {
        response?: unknown
        to?: unknown
        name?: unknown
      }

      return typeof response === 'object' &&
        response !== null &&
        (to === null || typeof to === 'string') &&
        (name === null || (typeof name === 'string' && name.length <= 200))
        ? { value: { response: response as Record<string, unknown>, to, name } }
        : { issues: [{ message: 'This page is out of date. Reload it and try again.' }] }
    },
  },
}

/** The passkey's answer, checked by the auth, which signs the visitor in. */
export const signInWithPasskey = signingIn
  .args(args('string'))
  .input(ceremony)
  .handler(async ({ input: { response, to }, ctx: { panel } }) => {
    const keys = panel.auth.passkeys

    if (!keys) notAllowed('[press] not allowed')

    const attempt = await limited(panel, { kind: 'passkey', email: null })
    const answer = await keys.signIn(response)

    if (refused(answer)) say(await wordsOf(panel), answer)

    await panel.auth.limit?.succeeded?.(attempt)
    redirect((safeReturn(to) ?? landingOf(panel)) as never)
  })

/** A new account, signed in at once - unless it waits for its email to be verified. */
export const registerAccount = signingIn
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [login], input: form, ctx: { panel } }) => {
    const register = panel.auth.register

    if (!register || !panel.auth.pages?.register) notAllowed('[press] not allowed')

    const messages = await wordsOf(panel)
    const name = text(form, 'name').trim()
    const email = text(form, 'email').trim().toLowerCase()
    const password = text(form, 'password')
    const errors: Record<string, string> = {}

    if (!name) errors.name = messages.required
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) errors.email = messages.invalidEmail
    if (!password) errors.password = messages.required
    else if (password !== text(form, 'confirm')) errors.confirm = messages.passwordsDiffer
    if (Object.keys(errors).length > 0) fieldErrors(errors)

    await limited(panel, { kind: 'register', email })

    const answer = await register({ name, email, password })

    if (refused(answer)) say(messages, answer)

    const to = safeReturn(form.get('to'))

    if (answer && 'verifyEmail' in answer) {
      await flash(messages.verifyEmailSent)
      redirect(withTo(login, to) as never)
    }

    redirect((to ?? afterRegisterOf(panel)) as never)
  })

/**
 * A forgotten password: the auth mails a link. Answered the same whether the
 * email has an account, so the form cannot be used to find out who does.
 */
export const requestPasswordReset = signingIn
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [login], input: form, ctx: { panel } }) => {
    const at = panel.auth.pages?.resetPassword
    const reset = panel.auth.passwordReset

    if (!at || !reset) notAllowed('[press] not allowed')

    const messages = await wordsOf(panel)
    const email = text(form, 'email').trim().toLowerCase()

    if (!/^[^\s@]+@[^\s@]+$/.test(email)) fieldErrors({ email: messages.invalidEmail })

    await limited(panel, { kind: 'reset-password', email })
    await reset.request(email, at)
    await flash(messages.resetLinkSent)
    redirect(login as never)
  })

/** The new password, with the token the link carried. */
export const resetPassword = signingIn
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [login], input: form, ctx: { panel } }) => {
    const reset = panel.auth.passwordReset

    if (!reset || !panel.auth.pages?.resetPassword) notAllowed('[press] not allowed')

    const messages = await wordsOf(panel)
    const password = text(form, 'password')

    if (!password) fieldErrors({ password: messages.required })
    if (password !== text(form, 'confirm')) fieldErrors({ confirm: messages.passwordsDiffer })

    const answer = await reset.reset(text(form, 'token'), password)

    if (refused(answer)) say(messages, answer)

    await flash(messages.passwordWasReset)
    redirect(login as never)
  })

// ── The security page ──────────────────────────────────────────────────────

/** Into the panel the first bound argument names - its authorize, signed in included - with its auth. */
const securing = pressAction.use(async ({ args: bound, next }) => {
  const at = (bound as unknown[] | undefined)?.[0]

  if (typeof at !== 'string') notAllowed('[press] not allowed')

  const panel = panelAt(at)

  if (!panel.auth || !(await panel.authorize(panel.params))) notAllowed('[press] not allowed')

  return next({ ctx: { panel: panel as typeof panel & { auth: SignInSetup } } })
})

/** Two-factor, started: the secret and the recovery codes, for the page to show. On once a code is confirmed. */
export const enableTwoFactor = securing
  .args(args('string'))
  .input(formData)
  .handler(async ({ input: form, ctx: { panel } }) => {
    const twoFactor = panel.auth.twoFactor

    if (!twoFactor) notAllowed('[press] not allowed')

    const messages = await panel.messages(panel.params)
    const password = text(form, 'password')

    if (!password) fieldErrors({ password: messages.required })

    const answer = await twoFactor.enable(password)

    if (refused(answer)) say(messages, answer)

    return answer
  })

/** The first code from the app: two-factor is on. */
export const confirmTwoFactor = securing
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [at], input: form, ctx: { panel } }) => {
    const twoFactor = panel.auth.twoFactor

    if (!twoFactor) notAllowed('[press] not allowed')

    const messages = await panel.messages(panel.params)
    const code = text(form, 'code').replace(/\s+/g, '')

    if (!code) fieldErrors({ code: messages.required })

    const answer = await twoFactor.confirm(code)

    if (refused(answer)) say(messages, answer)

    await flash(messages.twoFactorTurnedOn)
    revalidate('all' as never)
    redirect(`${at}/security` as never)
  })

export const disableTwoFactor = securing
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [at], input: form, ctx: { panel } }) => {
    const twoFactor = panel.auth.twoFactor

    if (!twoFactor) notAllowed('[press] not allowed')

    const messages = await panel.messages(panel.params)
    const password = text(form, 'password')

    if (!password) fieldErrors({ password: messages.required })

    const answer = await twoFactor.disable(password)

    if (refused(answer)) say(messages, answer)

    await flash(messages.twoFactorTurnedOff)
    revalidate('all' as never)
    redirect(`${at}/security` as never)
  })

/** The challenge a new passkey signs, for the browser's ceremony. */
export const passkeyRegistrationOptions = securing.args(args('string')).handler(async ({ ctx: { panel } }) => {
  const keys = panel.auth.passkeys

  if (!keys) notAllowed('[press] not allowed')

  const answer = await keys.addOptions()

  if (refused(answer)) say(await panel.messages(panel.params), answer)

  return answer
})

/** The new passkey, checked by the auth and kept. */
export const addPasskey = securing
  .args(args('string'))
  .input(ceremony)
  .handler(async ({ args: [at], input: { response, name }, ctx: { panel } }) => {
    const keys = panel.auth.passkeys

    if (!keys) notAllowed('[press] not allowed')

    const messages = await panel.messages(panel.params)
    const answer = await keys.add(response, name)

    if (refused(answer)) say(messages, answer, answer.error === 'passkey-failed' ? 'passkeyNotAdded' : undefined)

    await flash(messages.passkeyAdded)
    redirect(`${at}/security` as never)
  })

/** A passkey of the visitor's, removed. The auth checks it is theirs. */
export const removePasskey = securing
  .args(args('string', 'string'))
  .handler(async ({ args: [at, id], ctx: { panel } }) => {
    const keys = panel.auth.passkeys

    if (!keys) notAllowed('[press] not allowed')

    await keys.remove(id)
    await flash((await panel.messages(panel.params)).passkeyRemoved)
    redirect(`${at}/security` as never)
  })

// ── Confirming who someone is ──────────────────────────────────────────────

/** One try at saying who they are, counted, and cleared once it was right. */
async function identified(
  panel: SignIn & Pick<PanelVisit, 'params'>,
  kind: Attempt['kind'],
  attempt: () => Done | Promise<Done>,
  instead?: keyof Messages,
): Promise<void> {
  const counted = await limited(panel, { kind, email: (await panel.auth.user())?.email?.toLowerCase() ?? null })
  const answer = await attempt()

  if (refused(answer)) {
    const messages = await panel.messages(panel.params)

    say(messages, answer, answer.error === 'passkey-failed' ? instead : undefined)
  }

  await panel.auth.limit?.succeeded?.(counted)
}

/** Their password, or a code: posted from the dialog an action's refusal opened. */
export const confirmIdentity = securing
  .args(args('string'))
  .input(formData)
  .handler(async ({ input: form, ctx: { panel } }) => {
    const identity = panel.auth.identity

    if (!identity) notAllowed('[press] not allowed')

    const method = text(form, 'method')
    const field = method === 'password' ? 'password' : 'code'
    const given = field === 'password' ? text(form, field) : text(form, field).replace(/\s+/g, '')

    if (!given) fieldErrors({ [field]: (await panel.messages(panel.params)).required })

    await identified(panel, field === 'password' ? 'sign-in' : 'two-factor', () =>
      field === 'password'
        ? identity.withPassword(given)
        : identity.withCode({ code: given, recovery: method === 'recovery' }),
    )
  })

/** The challenge one of their passkeys signs, for the browser's ceremony. */
export const identityPasskeyOptions = securing.args(args('string')).handler(async ({ ctx: { panel } }) => {
  if (!panel.auth.passkeys) notAllowed('[press] not allowed')

  return panel.auth.passkeys.signInOptions()
})

/** The passkey's answer: one of this visitor's own, or refused. */
export const confirmIdentityWithPasskey = securing
  .args(args('string'))
  .input(ceremony)
  .handler(async ({ input: { response }, ctx: { panel } }) => {
    const identity = panel.auth.identity

    if (!identity) notAllowed('[press] not allowed')

    await identified(panel, 'passkey', () => identity.withPasskey(response), 'passkeyNotConfirmed')
  })

/** For one with no password, code or passkey: signed out, and back here once signed in. */
export const confirmBySigningIn = securing
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [at], input: form, ctx: { panel } }) => {
    const login = panel.auth.pages.login

    if (!login) notAllowed('[press] not allowed')

    await panel.signOut?.()
    revalidate('all' as never)
    redirect(withTo(login, safeReturn(form.get('to')) ?? at) as never)
  })

// ── The profile page ───────────────────────────────────────────────────────

/** The visitor's name, and their email where Better Auth lets people change it. */
export const updateProfile = securing
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [at], input: form, ctx: { panel } }) => {
    const profile = panel.auth.profile

    if (!profile) notAllowed('[press] not allowed')

    const messages = await panel.messages(panel.params)
    const name = text(form, 'name').trim()
    const email = text(form, 'email').trim().toLowerCase()
    const errors: Record<string, string> = {}

    if (!name) errors.name = messages.required
    if (profile.changeEmail && !/^[^\s@]+@[^\s@]+$/.test(email)) errors.email = messages.invalidEmail
    if (Object.keys(errors).length > 0) fieldErrors(errors)

    const user = await panel.auth.user()

    // First: refused, nothing is saved. Better Auth throws on the email it already has.
    const moving = profile.changeEmail !== undefined && email !== user?.email?.toLowerCase()

    if (moving) {
      const answer = await profile.changeEmail!(email, `${at}/profile`)

      if (refused(answer)) say(messages, answer)
    }

    const answer = await profile.update({ name })

    if (refused(answer)) say(messages, answer)

    await flash(moving ? messages.emailChangeAsked : messages.profileSaved)
    // The sidebar shows the name, in the layout.
    revalidate('all' as never)
    redirect(`${at}/profile` as never)
  })

/** A new password, for one who knows the old: the visitor's other sessions are signed out. */
export const changePassword = securing
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [at], input: form, ctx: { panel } }) => {
    const password = panel.auth.profile?.password

    if (!password) notAllowed('[press] not allowed')

    const messages = await panel.messages(panel.params)
    const current = text(form, 'password')
    const next = text(form, 'newPassword')
    const errors: Record<string, string> = {}

    if (!current) errors.password = messages.required
    if (!next) errors.newPassword = messages.required
    else if (next !== text(form, 'confirm')) errors.confirm = messages.passwordsDiffer
    if (Object.keys(errors).length > 0) fieldErrors(errors)

    const answer = await password.change({ current, next })

    if (refused(answer)) {
      // About the new one, where SAID puts them under the only password a form has.
      if (answer.error === 'password-too-short') fieldErrors({ newPassword: messages.passwordTooShort })
      if (answer.error === 'password-too-long') fieldErrors({ newPassword: messages.passwordTooLong })

      say(messages, answer)
    }

    await flash(messages.passwordChanged)
    redirect(`${at}/profile` as never)
  })

/** One of the visitor's other sign-ins ended, by its name in the list. The auth checks it is theirs. */
export const signOutDevice = securing
  .args(args('string', 'string'))
  .handler(async ({ args: [at, id], ctx: { panel } }) => {
    const devices = panel.auth.profile?.devices

    if (!devices) notAllowed('[press] not allowed')

    const messages = await panel.messages(panel.params)
    const answer = await devices.signOut(id)

    if (refused(answer)) say(messages, answer)

    await flash(messages.deviceSignedOut)
    redirect(`${at}/profile` as never)
  })

/** Every sign-in of the visitor's ended but this one. */
export const signOutOtherDevices = securing.args(args('string')).handler(async ({ args: [at], ctx: { panel } }) => {
  const devices = panel.auth.profile?.devices

  if (!devices) notAllowed('[press] not allowed')

  const messages = await panel.messages(panel.params)
  const answer = await devices.signOutOthers()

  if (refused(answer)) say(messages, answer)

  await flash(messages.otherDevicesSignedOut)
  redirect(`${at}/profile` as never)
})
