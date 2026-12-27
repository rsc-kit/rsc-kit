/**
 * The Better Auth adapter: a panel handed the app's betterAuth() instance
 * fills every way in from it. Which ways in there are is Better Auth's own
 * config - email and password when it is enabled, passkeys and two-factor
 * when their plugins are installed, a button per social provider - so turning
 * a method on or off is turning it on or off in Better Auth.
 *
 * Nothing here imports better-auth. The app's instance is handed in and press
 * calls `auth.api.*` on it from the server, with the visitor's headers;
 * rscKitCookies() puts what it sets on the response.
 */

import { cache } from '@rsc-kit/core/cache'
import { cookies, headers } from '@rsc-kit/core/request'
import { refused } from './contract.js'
import type {
  AuthError,
  AuthUser,
  Done,
  IdentityWays,
  PasskeyEntry,
  Provider,
  Refused,
  SignedInDevice,
  SignInPages,
  WaysIn,
} from './contract.js'
import { confirmedLately, keepConfirmed } from './identity.js'
import type { ConfirmedSession } from './identity.js'

/** The app's `betterAuth()` instance. Typed loosely: its api's shape depends on its plugins. */
export interface BetterAuthInstance {
  api: object
  options: object
  handler: unknown
  $context?: Promise<unknown>
}

/** A way in Better Auth has on that a panel may leave out: `definePanel({ signInExcept: ['passkeys'] })`. */
export type SignInMethod = 'password' | 'passkeys' | 'two-factor' | 'oauth'

/** Whether it is the app's betterAuth() instance. */
export function isBetterAuth(auth: unknown): auth is BetterAuthInstance {
  const it = auth as { api?: { getSession?: unknown }; options?: unknown; handler?: unknown } | null

  return (
    typeof it === 'object' &&
    it !== null &&
    typeof it.api?.getSession === 'function' &&
    typeof it.options === 'object' &&
    typeof it.handler === 'function'
  )
}

const LABELS: Record<string, string> = {
  apple: 'Apple',
  discord: 'Discord',
  facebook: 'Facebook',
  github: 'GitHub',
  gitlab: 'GitLab',
  google: 'Google',
  linkedin: 'LinkedIn',
  microsoft: 'Microsoft',
  slack: 'Slack',
  twitter: 'X',
}

/** A provider's button, named from its id. */
export function providerOf(id: string): Provider {
  return { id, label: LABELS[id] ?? id.charAt(0).toUpperCase() + id.slice(1) }
}

type Endpoint = (context: { body?: unknown; query?: unknown; headers: Headers }) => Promise<unknown>

/** What Better Auth's error said, by its code: INVALID_EMAIL_OR_PASSWORD. Null for anything else thrown. */
export function codeOf(error: unknown): string | null {
  const body = (error as { body?: { code?: unknown } } | null)?.body

  return typeof body?.code === 'string' ? body.code : null
}

const no = (error: AuthError): Refused => ({ error })

/**
 * Call it, and say a Better Auth refusal as press's: each code in `codes` by
 * name, any other by `otherwise`. Anything that is not Better Auth's is thrown.
 */
async function asked<T>(
  run: () => Promise<T>,
  otherwise: AuthError,
  codes: Record<string, AuthError> = {},
): Promise<T | Refused> {
  try {
    return await run()
  } catch (error) {
    const code = codeOf(error)

    if (code === null) throw error

    return no(codes[code] ?? otherwise)
  }
}

const PASSWORD_CODES: Record<string, AuthError> = {
  PASSWORD_TOO_SHORT: 'password-too-short',
  PASSWORD_TOO_LONG: 'password-too-long',
  INVALID_EMAIL: 'invalid-email',
}

/** The admin plugin's ban, said once whoever it is has proved who they are. */
const BANNED: Record<string, AuthError> = { BANNED_USER: 'banned' }

/** A change to how one signs in: Better Auth asks for the password, and a fresh session. */
const SENSITIVE: Record<string, AuthError> = {
  INVALID_PASSWORD: 'wrong-password',
  SESSION_EXPIRED: 'sign-in-again',
  SESSION_NOT_FRESH: 'sign-in-again',
}

type Session = {
  user?: AuthUser & { twoFactorEnabled?: boolean | null }
  session?: ConfirmedSession & { token?: string; activeOrganizationId?: string | number | null }
} | null

type Kept = { token: string; userId: string; userAgent?: string | null; updatedAt?: Date | string | null }

/**
 * A sign-in's name in the page: its token's digest, since the token itself is
 * the way in, and one kept in secondary storage may have no id.
 */
async function nameOf(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))

  return Array.from(new Uint8Array(digest).slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** auth.api[name], called as this visitor. */
export const callOf =
  (auth: BetterAuthInstance) =>
  async <T = unknown>(name: string, context: { body?: unknown; query?: unknown } = {}): Promise<T> => {
    const found = (auth.api as Record<string, unknown>)[name]

    if (typeof found !== 'function') throw new Error(`[press] auth.api.${name} is not there: is its plugin installed?`)

    return (await (found as Endpoint)({ ...context, headers: await headers() })) as T
  }

/** The session, looked up once a request however many parts ask. */
export const sessionOf = cache(async (auth: BetterAuthInstance) => callOf(auth)<Session>('getSession'))

/**
 * A panel's auth from the app's betterAuth() instance: each way in on when
 * Better Auth has it on, less any in `except`. Checked against the pages the
 * panel mounts, each error naming its fix.
 */
export function fromBetterAuth(
  auth: BetterAuthInstance,
  pages: SignInPages,
  except: readonly SignInMethod[] = [],
  limited = false,
): WaysIn {
  const settings = auth.options as {
    plugins?: readonly { id?: unknown; options?: Record<string, unknown> }[]
    emailAndPassword?: { enabled?: boolean; disableSignUp?: boolean; sendResetPassword?: unknown }
    socialProviders?: Record<string, unknown>
    disabledPaths?: readonly string[]
    user?: { changeEmail?: { enabled?: boolean } }
  }
  const plugins = (settings.plugins ?? []).map((plugin) => plugin.id)
  const off = new Set(except)

  for (const method of except) {
    if (!['password', 'passkeys', 'two-factor', 'oauth'].includes(method))
      throw new Error(
        `[press] definePanel's signInExcept takes 'password', 'passkeys', 'two-factor' or 'oauth', not ${JSON.stringify(method)}`,
      )
  }

  if (plugins.at(-1) !== 'rsc-kit-cookies')
    throw new Error(
      plugins.includes('rsc-kit-cookies')
        ? `[press] rscKitCookies() is in betterAuth's plugins but not last: move it to the end, so it passes on what the others set`
        : `[press] betterAuth() needs rscKitCookies() from '@rsc-kit/core/better-auth' LAST in its plugins, or a sign-in's cookie never reaches the browser`,
    )

  const password = settings.emailAndPassword?.enabled === true && !off.has('password')
  const keys = plugins.includes('passkey') && !off.has('passkeys')
  const two = plugins.includes('two-factor') && password && !off.has('two-factor')
  const providers = off.has('oauth')
    ? []
    : Object.entries(settings.socialProviders ?? {})
        .filter(([, provider]) => provider && (provider as { enabled?: boolean }).enabled !== false)
        .map(([id]) => providerOf(id))
  // Better Auth's lastLoginMethod() keeps it in a cookie the page may read.
  const last = (settings.plugins ?? []).find((plugin) => plugin.id === 'last-login-method')
  const reset = password && typeof settings.emailAndPassword?.sendResetPassword === 'function'

  if (pages.login && !password && !keys && providers.length === 0)
    throw new Error(
      `[press] the panel has a login page and betterAuth() no way in: enable emailAndPassword, add passkey() from '@better-auth/passkey', or a socialProviders entry - or login: false, for a panel with no login page`,
    )

  if (pages.register && (!password || settings.emailAndPassword?.disableSignUp))
    throw new Error(
      !password
        ? `[press] the panel's register page signs up with a password: enable betterAuth({ emailAndPassword: { enabled: true } }), or leave register out - an OAuth sign-in makes the account itself`
        : `[press] the panel has a register page and betterAuth({ emailAndPassword: { disableSignUp: true } }): leave register out, or let people sign up`,
    )

  if (pages.resetPassword && !reset)
    throw new Error(
      `[press] the panel's reset page mails a link: give betterAuth({ emailAndPassword: { sendResetPassword } }) the function that sends it`,
    )

  // Each page's way in, still answered over HTTP by the catch-all route:
  // a second door beside the panel's, which its signInLimit does not count.
  const doors = [
    ...(pages.login && password ? ['/sign-in/email'] : []),
    ...(pages.login && two ? ['/two-factor/verify-totp', '/two-factor/verify-backup-code'] : []),
    ...(pages.login && keys ? ['/passkey/generate-authenticate-options', '/passkey/verify-authentication'] : []),
    ...(pages.register ? ['/sign-up/email'] : []),
    ...(pages.resetPassword ? ['/request-password-reset', '/reset-password'] : []),
  ]
  const answered = new Set(Object.values(auth.api).map((endpoint) => (endpoint as { path?: unknown }).path))
  const open = doors.filter((path) => answered.has(path) && !settings.disabledPaths?.includes(path))

  if (open.length > 0) {
    const said =
      `[press] Better Auth still answers ${open.join(', ')} over HTTP, a way in beside the panel's sign-in pages: ` +
      `add them to betterAuth({ disabledPaths: [${open.map((path) => `'${path}'`).join(', ')}] }). ` +
      `The panel calls auth.api, which disabledPaths leaves alone`

    // With a signInLimit the open door is a way round it, so it is refused.
    // With none (false), Better Auth's own rate limiter guards it, and an app
    // may keep it on purpose - for a client of Better Auth's own - so it is said.
    if (limited) throw new Error(`${said}; signInLimit does not count them`)

    console.warn(`${said}. Kept on purpose, for a client of Better Auth's own, this is only a warning`)
  }

  const call = callOf(auth)
  const session = async () => (await sessionOf(auth))?.session
  /**
   * The visitor's own sign-ins, this one first. Read from Better Auth's store
   * rather than auth.api.listSessions, which hands out tokens and so refuses
   * anyone who signed in more than a day ago.
   */
  const signIns = async (): Promise<(Kept & { current: boolean })[]> => {
    const here = await sessionOf(auth)
    const token = here?.session?.token
    const userId = (here?.user as { id?: string } | undefined)?.id
    const store = (
      (await auth.$context) as
        { internalAdapter?: { listSessions(userId: string, options: object): Promise<Kept[]> } } | undefined
    )?.internalAdapter

    if (!token || !userId || !store) return []

    const found = await store.listSessions(userId, { onlyActiveSessions: true })

    // With sessions kept only in the cookie there is no list that has this one.
    if (!found.some((each) => each.token === token)) return []

    const at = (each: Kept) => (each.updatedAt ? new Date(each.updatedAt).getTime() : 0)

    return found
      .map((each) => ({ ...each, current: each.token === token }))
      .sort((a, b) => Number(b.current) - Number(a.current) || at(b) - at(a))
  }
  const hasPassword = async () =>
    (await call<{ providerId?: string }[]>('listUserAccounts')).some((account) => account.providerId === 'credential')
  const hasTwoFactor = async () => (await sessionOf(auth))?.user?.twoFactorEnabled === true
  const waysToConfirm = async (): Promise<IdentityWays> => {
    const code = two && (await hasTwoFactor())

    return {
      code,
      password: password && !code && (await hasPassword()),
      passkey: keys && ((await call<unknown[] | null>('listPasskeys')) ?? []).length > 0,
    }
  }

  return {
    user: async () => {
      const user = (await sessionOf(auth))?.user

      return user ? { name: user.name, email: user.email ?? null, image: user.image ?? null } : null
    },
    signOut: async () => void (await call('signOut')),
    profile: {
      update: async ({ name }): Promise<Done> => {
        const answer = await asked(() => call('updateUser', { body: { name } }), 'sign-in-again')

        return refused(answer) ? answer : undefined
      },
      devices: {
        list: async (): Promise<SignedInDevice[]> =>
          Promise.all(
            (await signIns()).map(async ({ token, current, userAgent, updatedAt }) => ({
              id: await nameOf(token),
              current,
              userAgent: userAgent ?? null,
              lastUsedAt: updatedAt ?? null,
            })),
          ),
        signOut: async (id): Promise<Done> => {
          for (const { token, current } of await signIns()) {
            if (current || (await nameOf(token)) !== id) continue

            const answer = await asked(() => call('revokeSession', { body: { token } }), 'sign-in-again')

            return refused(answer) ? answer : undefined
          }
        },
        signOutOthers: async (): Promise<Done> => {
          const answer = await asked(() => call('revokeOtherSessions'), 'sign-in-again')

          return refused(answer) ? answer : undefined
        },
      },
      ...(settings.user?.changeEmail?.enabled
        ? {
            // Answered the same for an email another account has: Better Auth does not say whose is taken.
            changeEmail: async (newEmail: string, callbackURL: string): Promise<Done> => {
              const answer = await asked(
                () => call('changeEmail', { body: { newEmail, callbackURL } }),
                'invalid-email',
                SENSITIVE,
              )

              return refused(answer) ? answer : undefined
            },
          }
        : {}),
      ...(password
        ? {
            password: {
              has: hasPassword,
              change: async ({ current, next }: { current: string; next: string }): Promise<Done> => {
                const answer = await asked(
                  () =>
                    call('changePassword', {
                      body: { currentPassword: current, newPassword: next, revokeOtherSessions: true },
                    }),
                  'wrong-password',
                  { ...PASSWORD_CODES, ...SENSITIVE },
                )

                return refused(answer) ? answer : undefined
              },
            },
          }
        : {}),
    },
    identity: {
      confirmed: async () => confirmedLately(await session()),
      ways: waysToConfirm,
      withPassword: async (given): Promise<Done> => {
        // With two-factor on, the password alone is half of who they are.
        if (!(await waysToConfirm()).password) return no('wrong-password')

        const answer = await asked(() => call('verifyPassword', { body: { password: given } }), 'wrong-password', {
          SESSION_EXPIRED: 'sign-in-again',
        })

        if (refused(answer)) return answer

        await keepConfirmed(await session())
      },
      withCode: async ({ code, recovery }): Promise<Done> => {
        // Asked of one still turning it on, the code would turn it on.
        if (!(await waysToConfirm()).code) return no('wrong-code')

        const answer = await asked(
          () => call(recovery ? 'verifyBackupCode' : 'verifyTOTP', { body: { code } }),
          'wrong-code',
          // The session ended meanwhile, so it looked for a sign-in's code step.
          { INVALID_TWO_FACTOR_COOKIE: 'sign-in-again' },
        )

        if (refused(answer)) return answer

        await keepConfirmed(await session())
      },
      withPasskey: async (response): Promise<Done> => {
        const before = await session()
        const theirs = keys ? ((await call<{ credentialID?: string }[] | null>('listPasskeys')) ?? []) : []

        // Better Auth signs in whoever the passkey belongs to, so someone
        // else's would change who is here: it is asked only about their own.
        if (!before || !theirs.some((key) => key.credentialID === response.id)) return no('passkey-failed')

        const answer = await asked(() => call('verifyPasskeyAuthentication', { body: { response } }), 'passkey-failed')

        if (refused(answer)) return answer

        // That made a session, which is the confirmation. It takes the old
        // one's place: in the same organization, and the old one ended.
        if (before.activeOrganizationId != null)
          await call('setActiveOrganization', { body: { organizationId: before.activeOrganizationId } })
        if (before.token) await call('revokeSession', { body: { token: before.token } })
      },
    },
    ...(last
      ? {
          lastUsed: async () => {
            const name = last.options?.cookieName
            const method = (await cookies()).get(
              typeof name === 'string' ? name : 'better-auth.last_used_login_method',
            )?.value

            return method === 'email' ? 'password' : (method ?? null)
          },
        }
      : {}),
    ...(password
      ? {
          signIn: async ({ email, password, remember }) => {
            const answer = await asked(
              () =>
                call<{ twoFactorRedirect?: boolean }>('signInEmail', {
                  body: { email, password, rememberMe: remember },
                }),
              'wrong-credentials',
              { EMAIL_NOT_VERIFIED: 'email-not-verified', ...BANNED },
            )

            if (refused(answer)) return answer

            return answer?.twoFactorRedirect ? { twoFactor: true as const } : undefined
          },
          register: async ({ name, email, password }) => {
            const answer = await asked(
              () => call<{ token?: string | null }>('signUpEmail', { body: { name, email, password } }),
              'email-taken',
              PASSWORD_CODES,
            )

            if (refused(answer)) return answer

            // No session: the account waits for its email to be verified.
            return answer?.token ? undefined : { verifyEmail: true as const }
          },
        }
      : {}),
    ...(reset
      ? {
          passwordReset: {
            request: async (email, page) => {
              // The same answer whether the email has an account.
              await asked(() => call('requestPasswordReset', { body: { email, redirectTo: page } }), 'invalid-email')
            },
            reset: async (token, newPassword): Promise<Done> => {
              const answer = await asked(
                () => call('resetPassword', { body: { newPassword, token } }),
                'invalid-token',
                PASSWORD_CODES,
              )

              return refused(answer) ? answer : undefined
            },
          },
        }
      : {}),
    ...(two
      ? {
          twoFactor: {
            enabled: hasTwoFactor,
            verify: async ({ code, recovery, trust }): Promise<Done> => {
              const answer = await asked(
                () => call(recovery ? 'verifyBackupCode' : 'verifyTOTP', { body: { code, trustDevice: trust } }),
                'wrong-code',
                // Whose sign-in this is lives in a cookie Better Auth set: gone or used up.
                { INVALID_TWO_FACTOR_COOKIE: 'expired', ...BANNED },
              )

              return refused(answer) ? answer : undefined
            },
            enable: async (given) => {
              const answer = await asked(
                () =>
                  call<{ totpURI: string; backupCodes: string[] }>('enableTwoFactor', {
                    body: { password: given },
                  }),
                'wrong-password',
                SENSITIVE,
              )

              if (refused(answer)) return answer

              const { totpURI, backupCodes } = answer

              return {
                uri: totpURI,
                secret: new URL(totpURI).searchParams.get('secret') ?? '',
                recoveryCodes: backupCodes,
              }
            },
            confirm: async (code): Promise<Done> => {
              const answer = await asked(() => call('verifyTOTP', { body: { code } }), 'wrong-code')

              return refused(answer) ? answer : undefined
            },
            disable: async (given): Promise<Done> => {
              const answer = await asked(
                () => call('disableTwoFactor', { body: { password: given } }),
                'wrong-password',
                SENSITIVE,
              )

              return refused(answer) ? answer : undefined
            },
          },
        }
      : {}),
    ...(keys
      ? {
          passkeys: {
            signInOptions: () => call('generatePasskeyAuthenticationOptions'),
            signIn: async (response): Promise<Done> => {
              const answer = await asked(
                () => call('verifyPasskeyAuthentication', { body: { response } }),
                'passkey-failed',
                BANNED,
              )

              return refused(answer) ? answer : undefined
            },
            addOptions: async () => {
              const user = (await sessionOf(auth))?.user

              return asked(
                () => call('generatePasskeyRegistrationOptions', { query: { name: user?.email ?? undefined } }),
                'sign-in-again',
              )
            },
            add: async (response, name): Promise<Done> => {
              const answer = await asked(
                () => call('verifyPasskeyRegistration', { body: { response, ...(name ? { name } : {}) } }),
                'passkey-failed',
              )

              return refused(answer) ? answer : undefined
            },
            list: async () => (await call<PasskeyEntry[] | null>('listPasskeys')) ?? [],
            remove: async (id) => void (await call('deletePasskey', { body: { id } })),
          },
        }
      : {}),
    ...(providers.length > 0
      ? {
          oauth: {
            providers,
            start: async (provider, back) => {
              const answer = await call<{ url?: string }>('signInSocial', {
                body: {
                  provider,
                  callbackURL: back.to,
                  newUserCallbackURL: back.newUser,
                  errorCallbackURL: back.error,
                },
              })

              if (!answer?.url) throw new Error(`[press] Better Auth gave no url to sign in with ${provider}`)

              return answer.url
            },
          },
        }
      : {}),
  }
}
