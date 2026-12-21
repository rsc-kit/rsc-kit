// A panel's sign-in pages, for one with an `auth`. Login,
// Register and ResetPassword are mounted outside the panel - a visitor not
// signed in has no panel to be in - and drawn in the theme's Bare frame.
// Security is inside it, behind its guard.

import { Suspense } from 'react'
import type { ReactNode } from 'react'
import { notFound } from '@rsc-kit/core/not-found'
import { redirect } from '@rsc-kit/core/redirect'
import { connection } from '@rsc-kit/core/request'
import {
  addPasskey,
  confirmTwoFactor,
  disableTwoFactor,
  enableTwoFactor,
  passkeyRegistrationOptions,
  passkeySignInOptions,
  registerAccount,
  removePasskey,
  requestPasswordReset,
  resetPassword,
  signInWithPasskey,
  signInWithPassword,
  signInWithProvider,
  verifyTwoFactor,
} from '../auth/actions.js'
import { hasSecurity } from '../auth/contract.js'
import type { SignInSetup } from '../auth/contract.js'
import { elsewhere, safeReturn, searchOf, signedIn, withTo } from '../auth/session.js'
import type { Messages } from './messages.js'
import type { PanelHandle } from './registry.js'
import type { AdminTheme, ProviderButton, SecurityProps } from './theme.js'

type Search = { searchParams?: Promise<unknown> }
type Params = { params?: Promise<Record<string, unknown>> }

interface Panel {
  handle: PanelHandle
  theme: AdminTheme
  modeToggle: boolean
  /** Where this visit is: the panel's path, its segments filled. */
  baseOf: (params?: Promise<Record<string, unknown>>) => Promise<string>
  /** The panel's door: its authorize - signed in included - and the tenant. */
  enter: (base: string) => Promise<unknown>
  /** The panel's words for a visit at this base. */
  words: (base: string) => Promise<Messages>
}

export function authPages({ handle, theme, modeToggle, baseOf, enter, words }: Panel) {
  const auth = handle.auth
  const Bare = theme.Bare ?? (({ children }: { children: ReactNode }) => children)

  /** A sign-in page: no sidebar, its heading, the theme's form. */
  function framed(messages: Messages, title: string, description: string, form: ReactNode) {
    return (
      <Bare modeToggle={modeToggle} messages={messages}>
        <theme.Page title={title} description={description} messages={messages}>
          {form}
        </theme.Page>
      </Bare>
    )
  }

  const providersOf = (panel: SignInSetup, login: string, messages: Messages): ProviderButton[] =>
    (panel.oauth?.providers ?? []).map((provider) => ({
      id: provider.id,
      label: messages.continueWith.replace('{provider}', provider.label),
      action: signInWithProvider.bind(null, login, provider.id),
    }))

  /** Who is here: a signed-in visitor has nothing to sign in to, and goes where they were going. */
  async function arrived(
    search: unknown,
  ): Promise<{ auth: SignInSetup; login: string; to: string | null; messages: Messages }> {
    await connection()

    const login = auth?.pages?.login

    if (!auth || !login) notFound()

    const to = safeReturn(searchOf(search, 'to'))

    // panel.guest says this before anything is sent; the page says it too,
    // for an app that mounted it without - streamed, it is a later redirect.
    if (await signedIn(auth)) redirect(elsewhere(handle, search) as never)

    return { auth, login, to, messages: await handle.messages({}) }
  }

  async function LoginBody({ searchParams }: Search) {
    const search = await searchParams
    const { auth, login, to, messages } = await arrived(search)

    if (auth.twoFactor && searchOf(search, 'step') === 'two-factor') {
      const Challenge = theme.TwoFactorChallenge!

      return framed(
        messages,
        messages.twoFactorTitle,
        messages.twoFactorDescription,
        <Challenge
          to={to}
          action={verifyTwoFactor.bind(null, login)}
          restart={withTo(login, to)}
          messages={messages}
        />,
      )
    }

    const SignIn = theme.SignIn!

    return framed(
      messages,
      messages.signIn,
      messages.signInDescription,
      <SignIn
        to={to}
        messages={messages}
        {...(auth.signIn
          ? {
              password: {
                action: signInWithPassword.bind(null, login),
                ...(auth.pages?.resetPassword ? { forgot: auth.pages.resetPassword } : {}),
              },
            }
          : {})}
        {...(auth.pages?.register ? { register: withTo(auth.pages.register, to) } : {})}
        {...(auth.passkeys
          ? {
              passkey: {
                options: passkeySignInOptions.bind(null, login),
                verify: signInWithPasskey.bind(null, login),
              },
            }
          : {})}
        {...(auth.oauth ? { providers: providersOf(auth, login, messages) } : {})}
      />,
    )
  }

  async function RegisterBody({ searchParams }: Search) {
    const { auth, login, to, messages } = await arrived(await searchParams)

    if (!auth.pages?.register) notFound()

    const SignUp = theme.SignUp!

    return framed(
      messages,
      messages.register,
      messages.registerDescription,
      <SignUp
        action={registerAccount.bind(null, login)}
        login={withTo(login, to)}
        messages={messages}
        {...(auth.oauth ? { providers: providersOf(auth, login, messages) } : {})}
      />,
    )
  }

  async function ResetPasswordBody({ searchParams }: Search) {
    const search = await searchParams
    const { auth, login, messages } = await arrived(search)

    if (!auth.pages?.resetPassword) notFound()

    const token = searchOf(search, 'token')
    const Reset = theme.PasswordReset!

    return framed(
      messages,
      messages.forgotPasswordTitle,
      token ? messages.resetPasswordDescription : messages.forgotPasswordDescription,
      <Reset
        token={token}
        action={(token ? resetPassword : requestPasswordReset).bind(null, login)}
        login={login}
        messages={messages}
      />,
    )
  }

  async function SecurityBody({ params }: Params) {
    const base = await baseOf(params)

    await enter(base)

    if (!auth || !hasSecurity(auth)) notFound()

    const messages = await words(base)
    const listed = auth.passkeys ? ((await auth.passkeys.list()) ?? []) : []
    const props: Omit<SecurityProps, 'messages'> = {
      ...(auth.twoFactor
        ? {
            twoFactor: {
              enabled: (await auth.twoFactor.enabled()) === true,
              enable: enableTwoFactor.bind(null, base),
              confirm: confirmTwoFactor.bind(null, base),
              disable: disableTwoFactor.bind(null, base),
            },
          }
        : {}),
      ...(auth.passkeys
        ? {
            passkeys: {
              list: listed.map((passkey) => ({
                id: passkey.id,
                name: passkey.name || messages.passkeyUnnamed,
                createdAt: passkey.createdAt ? new Date(passkey.createdAt).toISOString() : null,
              })),
              options: passkeyRegistrationOptions.bind(null, base),
              add: addPasskey.bind(null, base),
              remove: removePasskey.bind(null, base),
            },
          }
        : {}),
    }
    const Security = theme.Security!

    return (
      <theme.Page title={messages.security} description={messages.securityDescription} messages={messages}>
        <Security {...props} messages={messages} />
      </theme.Page>
    )
  }

  // Each reads the request, so each waits in a boundary of its own, as the panel's pages do.
  const waiting =
    <P extends object>(Body: (props: P) => Promise<ReactNode>) =>
    (props: P = {} as P) => (
      <Suspense fallback={<theme.Loading kind="form" />}>
        <Body {...props} />
      </Suspense>
    )

  return {
    /** The login page, mounted at definePanel's login: export default panel.Login. */
    Login: waiting(LoginBody),
    /** The sign-up page, at definePanel's register. */
    Register: waiting(RegisterBody),
    /** A forgotten password, at emailAndPassword's resetPassword. */
    ResetPassword: waiting(ResetPasswordBody),
    /** Two-factor and passkeys, mounted inside the panel as src/app/admin/security/page.tsx. */
    Security: waiting(SecurityBody),
  }
}
