/**
 * A panel's sign-in, as press asks for it: who is signed in, and whatever
 * ways in the app has. Press draws a page for each capability given and none
 * for one left out, so the same panel works with Better Auth
 * (handed its betterAuth() instance), with an app's own login behind an API, and with no
 * login pages at all behind something that already protects it.
 *
 * Nothing here knows any auth library.
 */

/** Who is signed in, as the panel shows them. */
export interface AuthUser {
  name: string
  email?: string | null
  image?: string | null
}

/**
 * Why an attempt was refused. Press says each in the panel's words, under the
 * field it is about; an adapter's own `message` is shown instead when given.
 */
export type AuthError =
  | 'wrong-credentials'
  | 'email-not-verified'
  | 'email-taken'
  | 'invalid-email'
  | 'password-too-short'
  | 'password-too-long'
  | 'wrong-password'
  | 'wrong-code'
  | 'expired'
  | 'invalid-token'
  | 'passkey-failed'
  | 'sign-in-again'

export interface Refused {
  error: AuthError
  message?: string
}

/** Nothing for done, or why not. */
export type Done = void | undefined | Refused

type Maybe<T> = T | Promise<T>

/** How a theme names a sign-in provider's button: Google, GitHub. */
export interface Provider {
  id: string
  label: string
}

/** What a sign-in attempt is, for a rate limit to count. */
export interface Attempt {
  /** sign-in, two-factor and passkey are guesses at a secret; register and reset-password send mail or make accounts. */
  kind: 'sign-in' | 'two-factor' | 'register' | 'reset-password' | 'passkey'
  /** The email typed, lowercased; null where the form has none. */
  email: string | null
  /** The visitor's address, from requestClientIp(): null when the server did not say. */
  ip: string | null
}

/** A rate limit on press's sign-in actions, backed by whatever the app counts in. */
export interface SignInLimit {
  /** Before each attempt: how many seconds this one must wait, or 0 to let it through. */
  attempt(attempt: Attempt): Maybe<number>
  /** After a sign-in succeeded: clear what counted this visitor's failures. */
  succeeded?(attempt: Attempt): Maybe<void>
}

/** A passkey of the visitor's, on the security page. */
export interface PasskeyEntry {
  id: string
  name?: string | null
  createdAt?: Date | string | null
}

/**
 * A panel's sign-in, written by the app: `definePanel({ auth })`. Only `user`
 * is required; every other member is a way in, and the pages offer the ones
 * given. An app on Better Auth hands its betterAuth() instance instead, and
 * press fills these from it.
 */
export interface PanelAuth {
  /** The signed-in user, or null. Asked once a request. */
  user(): Maybe<AuthUser | null>
  /** Sign the visitor out. Runs in a server action. */
  signOut?(): Maybe<void>
  /** Email and password. `{ twoFactor: true }` sends the visitor to the code step. */
  signIn?(credentials: { email: string; password: string; remember: boolean }): Maybe<Done | { twoFactor: true }>
  /** A new account, signed in - or `{ verifyEmail: true }` when it waits for a link first. */
  register?(account: { name: string; email: string; password: string }): Maybe<Done | { verifyEmail: true }>
  passwordReset?: {
    /** Mail a link to `page` with ?token= - or nothing, for an email with no account. */
    request(email: string, page: string): Maybe<void>
    reset(token: string, password: string): Maybe<Done>
  }
  /** A code after the password, turned on and off on the security page. */
  twoFactor?: {
    enabled(): Maybe<boolean>
    /** The code step. `expired` sends the visitor back to sign in again. */
    verify(answer: { code: string; recovery: boolean; trust: boolean }): Maybe<Done>
    /** Started with the password: the otpauth:// uri, its secret, the recovery codes. */
    enable(password: string): Maybe<{ uri: string; secret: string; recoveryCodes: string[] } | Refused>
    /** The first code from the app: on. */
    confirm(code: string): Maybe<Done>
    disable(password: string): Maybe<Done>
  }
  /** Passkeys: the browser's ceremony runs between an options call and its answer. */
  passkeys?: {
    signInOptions(): Maybe<unknown>
    signIn(response: Record<string, unknown>): Maybe<Done>
    addOptions(): Maybe<unknown>
    add(response: Record<string, unknown>, name: string | null): Maybe<Done>
    list(): Maybe<PasskeyEntry[]>
    remove(id: string): Maybe<void>
  }
  /** Buttons for OAuth providers: start() answers the url to send the visitor to. */
  oauth?: {
    providers: Provider[]
    start(provider: string, back: { to: string; newUser: string; error: string }): Maybe<string>
  }
}

/** Where the app mounted press's pages: `definePanel({ login, register, resetPassword })`. Each is optional. */
export interface SignInPages {
  /** panel.Login: '/login'. Without it a visitor not signed in is turned away, not sent to sign in. */
  login?: string
  /** panel.Register. Needs a way to register. */
  register?: string
  /** panel.ResetPassword. Needs a way to reset a password. */
  resetPassword?: string
}

/** A panel's auth as the panel keeps it: the ways in, where its pages are, and its limit. */
export interface SignInSetup extends PanelAuth {
  pages: SignInPages
  limit?: SignInLimit
}

/** Whether an answer is a refusal. */
export function refused(answer: unknown): answer is Refused {
  return typeof answer === 'object' && answer !== null && typeof (answer as { error?: unknown }).error === 'string'
}

const PATH = /^(\/[a-z0-9-]+)+$/

/** A panel's auth, checked once when it is defined: what it says it has, it has. */
export function checkAuth(auth: SignInSetup): void {
  if (typeof auth.user !== 'function')
    throw new Error(`[press] a panel's auth is the app's betterAuth() instance, or an object of its own with user()`)

  const pages = auth.pages

  for (const [name, at] of Object.entries(pages)) {
    if (at === undefined) continue
    if (typeof at !== 'string' || !PATH.test(at))
      throw new Error(
        `[press] definePanel's ${name} is where the app mounted panel.${name === 'login' ? 'Login' : name === 'register' ? 'Register' : 'ResetPassword'}: a path with no trailing slash and no [segment], ${JSON.stringify(at)}`,
      )
  }

  if ((pages.register || pages.resetPassword) && !pages.login)
    throw new Error(
      `[press] definePanel's register and resetPassword pages send the visitor on to sign in: give login too`,
    )

  if (pages.login && !auth.signIn && !auth.passkeys && !auth.oauth)
    throw new Error(
      `[press] the panel has a login page at ${pages.login} and its auth has no way to sign in: give signIn, passkeys or oauth, or leave login out`,
    )

  if (pages.register && !auth.register)
    throw new Error(
      `[press] the panel has a register page at ${pages.register} and its auth no register(): give it, or leave register out`,
    )

  if (pages.resetPassword && !auth.passwordReset)
    throw new Error(
      `[press] the panel has a reset page at ${pages.resetPassword} and its auth no passwordReset: give it, or leave resetPassword out`,
    )

  if (auth.twoFactor && !auth.signIn)
    throw new Error(`[press] auth's twoFactor asks for a code after the password: it needs signIn too`)

  const paths = Object.values(pages).filter((at) => typeof at === 'string')
  const same = paths.find((at, index) => paths.indexOf(at) !== index)

  if (same) throw new Error(`[press] the panel mounts two sign-in pages at ${same}`)
}

/** Whether the panel has a security page: something there for the visitor to change. */
export const hasSecurity = (auth: PanelAuth | null): boolean => !!auth && (!!auth.passkeys || !!auth.twoFactor)
