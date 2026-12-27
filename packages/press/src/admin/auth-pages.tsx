// A panel's sign-in pages, for one with an `auth`. Login,
// Register and ResetPassword are mounted outside the panel - a visitor not
// signed in has no panel to be in - and drawn in the theme's Bare frame.
// Security and Profile are inside it, behind its guard.

import { Suspense } from 'react'
import type { ReactNode } from 'react'
import { notFound } from '@rsc-kit/core/not-found'
import { redirect } from '@rsc-kit/core/redirect'
import { connection } from '@rsc-kit/core/request'
import {
  addPasskey,
  changePassword,
  confirmTwoFactor,
  disableTwoFactor,
  enableTwoFactor,
  passkeyRegistrationOptions,
  passkeySignInOptions,
  registerAccount,
  removePasskey,
  signOutDevice,
  signOutOtherDevices,
  requestPasswordReset,
  resetPassword,
  signInWithPasskey,
  signInWithPassword,
  signInWithProvider,
  updateProfile,
  verifyTwoFactor,
} from '../auth/actions.js'
import { hasSecurity } from '../auth/contract.js'
import { deviceOf } from '../auth/device.js'
import type { SignInSetup } from '../auth/contract.js'
import { elsewhere, safeReturn, searchOf, signedIn, withTo } from '../auth/session.js'
import { here } from '../dates.js'
import { format } from './messages.js'
import type { Messages } from './messages.js'
import { answered } from './posted.js'
import type { ActAnswer } from './posted.js'
import { contextOf, panelAt } from './registry.js'
import type { PanelHandle } from './registry.js'
import type { AdminTheme, ProfileProps, ProviderButton, SecurityProps } from './theme.js'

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
  /** The words when they are the same for every visit; null when the app is asked. */
  fixed: Messages | null
}

/** Values as a sign-in form posts them: a tick sent when on, nothing for one left out. */
function fields(values: Record<string, string | boolean | undefined>): FormData {
  const form = new FormData()

  for (const [name, value] of Object.entries(values))
    if (value !== undefined && value !== false) form.set(name, value === true ? 'on' : value)

  return form
}

/**
 * The `?error=` an OAuth sign-in comes back to the login page with, in the
 * panel's words, by Better Auth's code. Any other is oauthFailed - the url's text is the visitor's to change,
 * and is never shown.
 */
const OAUTH_SAID: Record<string, keyof Messages> = {
  access_denied: 'oauthCancelled',
  account_not_linked: 'oauthNotLinked',
  unable_to_link_account: 'oauthNotLinked',
  account_already_linked_to_different_user: 'oauthNotLinked',
  email_does_not_match: 'oauthNotLinked',
  signup_disabled: 'oauthSignUpClosed',
  email_not_found: 'oauthNoEmail',
  email_not_verified: 'emailNotVerified',
}

/**
 * A form as every visitor sees it, in place of the same one while the request
 * is read: it looks like the page, and takes nothing typed, which would be
 * lost when the real one replaces it.
 */
export const Meanwhile = ({ children }: { children: ReactNode }) => (
  <div inert aria-busy="true" style={{ display: 'contents' }}>
    {children}
  </div>
)

export function authPages({ handle, theme, modeToggle, baseOf, enter, words, fixed }: Panel) {
  const auth = handle.auth
  const Bare = theme.Bare ?? (({ children }: { children: ReactNode }) => children)

  const SignInPage = theme.SignInPage ?? theme.Page

  /** A sign-in page's heading and the theme's form. */
  const headed = (messages: Messages, title: string, description: string, form: ReactNode) => (
    <SignInPage title={title} description={description} messages={messages}>
      {form}
    </SignInPage>
  )

  const Icon = theme.ProviderIcon

  const providersOf = (panel: SignInSetup, login: string, messages: Messages): ProviderButton[] =>
    (panel.oauth?.providers ?? []).map((provider) => ({
      id: provider.id,
      label: messages.continueWith.replace('{provider}', provider.label),
      action: signInWithProvider.bind(null, login, provider.id),
      ...(Icon ? { icon: <Icon id={provider.id} label={provider.label} /> } : {}),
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

      return headed(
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

    const error = auth.oauth ? searchOf(search, 'error') : null

    return signInForm(auth, login, messages, {
      to,
      ...(error ? { error: messages[OAUTH_SAID[error] ?? 'oauthFailed'] } : {}),
      lastUsed: await auth.lastUsed?.(),
    })
  }

  /** The login form; with no visit, as it is before the request is read. */
  function signInForm(
    auth: SignInSetup,
    login: string,
    messages: Messages,
    { to, error, lastUsed }: { to: string | null; error?: string; lastUsed?: string | null | undefined } = { to: null },
  ) {
    const SignIn = theme.SignIn!

    return headed(
      messages,
      messages.signInTitle,
      messages.signInDescription,
      <SignIn
        to={to}
        messages={messages}
        {...(error ? { error } : {})}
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
        {...(lastUsed ? { lastUsed } : {})}
      />,
    )
  }

  async function RegisterBody({ searchParams }: Search) {
    const { auth, login, to, messages } = await arrived(await searchParams)

    if (!auth.pages?.register) notFound()

    return signUpForm(auth, login, messages, to)
  }

  function signUpForm(auth: SignInSetup, login: string, messages: Messages, to: string | null = null) {
    const SignUp = theme.SignUp!

    return headed(
      messages,
      messages.register,
      messages.registerDescription,
      <SignUp
        to={to}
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

    return resetForm(login, messages, searchOf(search, 'token'))
  }

  function resetForm(login: string, messages: Messages, token: string | null = null) {
    const Reset = theme.PasswordReset!

    return headed(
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

  async function devicesOf(base: string, messages: Messages): Promise<ProfileProps['devices']> {
    const found = (await auth?.profile?.devices?.list()) ?? []

    if (found.length === 0) return undefined

    const at = panelAt(base)
    const timeZone = (at && (await contextOf(at))?.timeZone) ?? here()
    const day = new Intl.DateTimeFormat(messages.locale, { dateStyle: 'medium', timeZone })

    return {
      list: found.map(({ id, current, userAgent, lastUsedAt }) => {
        const { browser, system } = deviceOf(userAgent)

        return {
          id,
          current,
          name:
            browser && system
              ? format(messages.device, { browser, system })
              : (browser ?? system ?? messages.unknownDevice),
          lastUsed: lastUsedAt ? day.format(new Date(lastUsedAt)) : null,
        }
      }),
      signOut: signOutDevice.bind(null, base),
      signOutOthers: signOutOtherDevices.bind(null, base),
    }
  }

  async function ProfileBody({ params }: Params) {
    const base = await baseOf(params)

    await enter(base)

    const profile = auth?.profile ?? notFound()
    const user = (await auth!.user()) ?? notFound()
    const messages = await words(base)
    const devices = await devicesOf(base, messages)
    const Profile = theme.Profile!

    return (
      <theme.Page title={messages.profile} description={messages.profileDescription} messages={messages}>
        <Profile
          user={{
            name: user.name,
            ...(user.email ? { email: user.email } : {}),
            ...(user.image ? { avatar: user.image } : {}),
          }}
          save={updateProfile.bind(null, base)}
          email={profile.changeEmail !== undefined}
          {...((await profile.password?.has()) ? { password: changePassword.bind(null, base) } : {})}
          {...(devices ? { devices } : {})}
          messages={messages}
        />
      </theme.Page>
    )
  }

  /**
   * A sign-in page. Only what the request changes waits for it - where to go
   * back to, an error, what this browser used last - so the frame, the heading
   * and the form are drawn at once, and the build can store them.
   */
  const page = (
    path: string | undefined,
    Body: (props: Search) => Promise<ReactNode>,
    first: (auth: SignInSetup, login: string, messages: Messages) => ReactNode,
  ) => {
    const login = auth?.pages.login
    const drawn = (messages: Messages, props: Search) => (
      <Bare modeToggle={modeToggle} messages={messages}>
        <Suspense fallback={<Meanwhile>{first(auth!, login!, messages)}</Meanwhile>}>
          <Body {...props} />
        </Suspense>
      </Bare>
    )

    // Words the app is asked for may read the request: the frame waits for them.
    async function Asked(props: Search) {
      await connection()

      return drawn(await handle.messages({}), props)
    }

    return (props: Search = {}) => {
      // Not one of this panel's pages: its body says so.
      if (!auth || !login || !path) return waiting(Body)(props)
      if (fixed) return drawn(fixed, props)

      return (
        <Suspense fallback={<theme.Loading kind="form" />}>
          <Asked {...props} />
        </Suspense>
      )
    }
  }

  // It reads the request, so it waits in a boundary of its own, as the panel's pages do.
  const waiting =
    <P extends object>(Body: (props: P) => Promise<ReactNode>) =>
    (props: P = {} as P) => (
      <Suspense fallback={<theme.Loading kind="form" />}>
        <Body {...props} />
      </Suspense>
    )

  /** One of the sign-in actions, bound to the login page as its form is, its redirect answered rather than thrown. */
  async function signingIn(run: (login: string) => Promise<unknown>): Promise<ActAnswer> {
    const login = auth?.pages?.login

    if (!login)
      throw new Error(`[press] panel.act.signIn posts to the sign-in pages' actions, and this panel has no login page`)

    return answered(() => run(login))
  }

  /**
   * The sign-in pages' actions, posted as their forms post them - the panel's
   * signInLimit, its checks, the auth - for an app's own tests, inside a
   * request whose response draft takes the cookies they set. A redirect is
   * the answer `{ redirected }`, as an action's caller is handed it.
   */
  const signIn = {
    password: (values: { email: string; password: string; remember?: boolean; to?: string }) =>
      signingIn((login) => signInWithPassword(login, fields(values))),
    twoFactor: (values: { code: string; recovery?: boolean; trust?: boolean; to?: string }) =>
      signingIn((login) =>
        verifyTwoFactor(
          login,
          fields({
            code: values.code,
            method: values.recovery ? 'recovery' : 'totp',
            trust: values.trust,
            to: values.to,
          }),
        ),
      ),
    register: (values: { name: string; email: string; password: string; confirm?: string; to?: string }) =>
      signingIn((login) => registerAccount(login, fields({ confirm: values.password, ...values }))),
    requestReset: (values: { email: string }) => signingIn((login) => requestPasswordReset(login, fields(values))),
    reset: (values: { token: string; password: string; confirm?: string }) =>
      signingIn((login) => resetPassword(login, fields({ confirm: values.password, ...values }))),
    provider: (provider: string, values: { to?: string } = {}) =>
      signingIn((login) => signInWithProvider(login, provider, fields(values))),
  }

  return {
    /** The sign-in pages' actions, for tests: panel.act.signIn. */
    signIn,
    /** The login page, mounted at definePanel's login: export default panel.Login. */
    Login: page(auth?.pages.login, LoginBody, signInForm),
    /** The sign-up page, at definePanel's register. */
    Register: page(auth?.pages.register, RegisterBody, signUpForm),
    /** A forgotten password, at emailAndPassword's resetPassword. */
    ResetPassword: page(auth?.pages.resetPassword, ResetPasswordBody, (_, login, messages) =>
      resetForm(login, messages),
    ),
    /** Two-factor and passkeys, mounted inside the panel as src/app/admin/security/page.tsx. */
    Security: waiting(SecurityBody),
    /** The visitor's own account, mounted inside the panel as src/app/admin/profile/page.tsx, with `profile: true`. */
    Profile: waiting(ProfileBody),
  }
}
