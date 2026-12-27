/**
 * A panel's sign-in as its pages and actions ask for it: who is signed in, and
 * the ways in Better Auth has on. better-auth.ts fills it from the app's
 * betterAuth() instance; an app does not write one. A panel signed in some
 * other way gives definePanel authorize, user and signOut, and has no pages.
 */

/** Who is signed in, as the panel shows them. */
export interface AuthUser {
  name: string
  email?: string | null
  image?: string | null
}

/** Why an attempt was refused. Press says each in the panel's words, under the field it is about. */
export type AuthError =
  | 'wrong-credentials'
  | 'email-not-verified'
  | 'banned'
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
  /** sign-in, two-factor and passkey are guesses at a secret; register, reset-password and invite send mail or make accounts. */
  kind: 'sign-in' | 'two-factor' | 'register' | 'reset-password' | 'passkey' | 'invite'
  /** The email typed, or invited, lowercased; null where the form has none. */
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

/** A browser the visitor is signed in on, on the profile page. */
export interface SignedInDevice {
  /** Names the sign-in to `devices.signOut`. Never its token, which would sign anyone in. */
  id: string
  /** The browser asking. */
  current: boolean
  userAgent?: string | null
  /** When it was last seen: Better Auth writes it once each `session.updateAge`, a day unless set. */
  lastUsedAt?: Date | string | null
}

/** How a visitor may say again who they are: what the panel's dialog offers them. */
export interface IdentityWays {
  /** A code from their authenticator app, or a recovery code: they have two-factor on. */
  code: boolean
  /** Their password: they have one, and no two-factor, which would want the code. */
  password: boolean
  passkey: boolean
}

/** Who is signed in, and a member for each way in Better Auth has on. The pages offer the ones there. */
export interface WaysIn {
  /** The signed-in user, or null. Asked once a request. */
  user(): Maybe<AuthUser | null>
  /** Sign the visitor out. Runs in a server action. */
  signOut(): Maybe<void>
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
  /** What the visitor may change about their own account, on the profile page: there when definePanel has `profile`. */
  profile?: {
    update(account: { name: string }): Maybe<Done>
    /** There when Better Auth lets people change their email. `page` is where a link it mails comes back to. */
    changeEmail?(email: string, page: string): Maybe<Done>
    /** There when people sign in with a password. */
    password?: {
      /** Whether this visitor has one: an account made with a provider or a passkey may not. */
      has(): Maybe<boolean>
      /** The visitor's other sessions are signed out. */
      change(passwords: { current: string; next: string }): Maybe<Done>
    }
    /** Where the visitor is signed in. Empty when Better Auth keeps no sessions on the server to list. */
    devices?: {
      /** This browser first, then the last used. */
      list(): Maybe<SignedInDevice[]>
      /** Sign one of the visitor's own out. One already gone is no error. */
      signOut(id: string): Maybe<Done>
      /** All but this one. */
      signOutOthers(): Maybe<Done>
    }
  }
  /** Asking who they are again, before an action that says confirmIdentity. */
  identity?: {
    /** Whether they signed in, or said who they are, in the last ten minutes. */
    confirmed(): Maybe<boolean>
    ways(): Maybe<IdentityWays>
    withPassword(password: string): Maybe<Done>
    withCode(answer: { code: string; recovery: boolean }): Maybe<Done>
    /** The browser's answer to passkeys.signInOptions(): refused for a passkey that is not this visitor's. */
    withPasskey(response: Record<string, unknown>): Maybe<Done>
  }
  /** How this browser signed in last: 'password', 'passkey' or a provider's id. Null when nothing says. */
  lastUsed?(): Maybe<string | null>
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
export interface SignInSetup extends WaysIn {
  pages: SignInPages
  limit?: SignInLimit
}

/** Whether an answer is a refusal. */
export function refused(answer: unknown): answer is Refused {
  return typeof answer === 'object' && answer !== null && typeof (answer as { error?: unknown }).error === 'string'
}

const PATH = /^(\/[a-z0-9-]+)+$/

/** Where the sign-in pages are, checked once when the panel is defined. better-auth.ts checks each has a way in behind it. */
export function checkPages(pages: SignInPages): void {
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

  const paths = Object.values(pages).filter((at) => typeof at === 'string')
  const same = paths.find((at, index) => paths.indexOf(at) !== index)

  if (same) throw new Error(`[press] the panel mounts two sign-in pages at ${same}`)
}

/** Whether the panel has a security page: something there for the visitor to change. */
export const hasSecurity = (auth: WaysIn | null): boolean => !!auth && (!!auth.passkeys || !!auth.twoFactor)
