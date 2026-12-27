// A panel's sign-in on Better Auth: a real betterAuth() over the memory
// adapter, its actions called as the browser would post them, the cookies it
// sets carried to the next request the way a browser carries them.

import { memoryStore } from '@rsc-kit/core/rate-limit'
import { createHmac } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import * as z from 'zod'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { twoFactor as twoFactorPlugin } from 'better-auth/plugins'
import { passkey } from '@better-auth/passkey'
import { rscKitCookies } from '@rsc-kit/core/better-auth'
import { withCache } from '@rsc-kit/core/cache'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { isRedirectSignal } from '@rsc-kit/core/redirect'
import { cookies, headers, withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { withRevalidation } from '@rsc-kit/core/revalidate'
import * as actions from '../src/auth/actions'
import { safeReturn } from '../src/auth/session'
import { definePanel } from '../src/admin/panel'
import { memorySource } from '../src/memory'
import { defineResource } from '../src/resource'
import { panelAt } from '../src/admin/registry'
import type { Tenancy } from '../src/admin/registry'
import type { AdminTheme, ProfileProps, SignInProps, SignUpProps, UserMenuProps } from '../src/admin/theme'
import { english } from '../src/admin/messages'
import { theme as bare } from './theme'

const theme: AdminTheme = {
  ...bare,
  SignIn: () => null,
  TwoFactorChallenge: () => null,
  SignUp: () => null,
  PasswordReset: () => null,
  Security: () => null,
  Profile: () => null,
  ProviderIcon: () => null,
}

const sent: { email: string; url: string }[] = []

/** Every Better Auth endpoint a panel's sign-in pages stand in for: off over HTTP, as the panel asks. */
const DOORS = [
  '/sign-in/email',
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
  '/passkey/generate-authenticate-options',
  '/passkey/verify-authentication',
  '/sign-up/email',
  '/request-password-reset',
  '/reset-password',
]

function makeAuth(
  more: {
    twoFactor?: boolean
    passkeys?: boolean
    google?: boolean
    signUp?: boolean
    open?: boolean
    changeEmail?: boolean
  } = {},
) {
  return betterAuth({
    baseURL: 'http://panel.test',
    ...(more.open ? {} : { disabledPaths: DOORS }),
    secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [], twoFactor: [], passkey: [] }),
    emailAndPassword: {
      enabled: true,
      sendResetPassword: async ({ user, url }) => void sent.push({ email: user.email, url }),
      ...(more.signUp === false ? { disableSignUp: true } : {}),
    },
    ...(more.changeEmail ? { user: { changeEmail: { enabled: true, updateEmailWithoutVerification: true } } } : {}),
    ...(more.google ? { socialProviders: { google: { clientId: 'dummy-id', clientSecret: 'dummy-secret' } } } : {}),
    logger: { disabled: true },
    plugins: [
      ...(more.twoFactor ? [twoFactorPlugin({ issuer: 'Press' })] : []),
      ...(more.passkeys ? [passkey()] : []),
      rscKitCookies(),
    ],
  })
}

let panels = 0

/** A panel signing in on its own betterAuth, at urls no other test's panel uses. */
function setUp(
  options: {
    tenancy?: boolean
    authorize?: () => boolean
    twoFactor?: boolean
    google?: boolean
    profile?: boolean
    changeEmail?: boolean
  } = {},
) {
  const n = ++panels
  const auth = makeAuth({
    twoFactor: options.twoFactor ?? true,
    google: options.google ?? true,
    changeEmail: options.changeEmail ?? false,
  })
  const login = `/login${n}`
  const register = `/register${n}`
  const path = `/admin${n}`
  const tenancy = options.tenancy
    ? ({
        tenants: () => [],
        current: () => null,
        switch: () => undefined,
        register: {
          path: `/teams${n}/new`,
          form: z.object({ name: z.string() }),
          create: () => ({ id: 'a', name: 'A' }),
        },
      } as unknown as Tenancy)
    : undefined
  const panel = definePanel({
    signInLimit: false,
    theme,
    path,
    resources: [],
    ...(options.authorize ? { authorize: options.authorize } : {}),
    ...(tenancy ? { tenancy } : {}),
    ...(options.profile ? { profile: true } : {}),
    auth,
    login,
    register,
    resetPassword: `/reset${n}`,
  })

  return { auth, panel, login, register, path, reset: `/reset${n}`, teams: `/teams${n}/new` }
}

type Outcome =
  { to: string } | { notFound: true } | { errors: Record<string, string[]> } | { refused: string } | { data: unknown }

/** What an action answered, as the browser would see it, and the cookies it set. */
async function posted(
  run: () => Promise<{ data?: unknown; validationErrors?: Record<string, string[]>; serverError?: string }>,
  cookie = '',
): Promise<{ outcome: Outcome; cookies: string[] }> {
  return withRequest(new Request('http://panel.test/x', { method: 'POST', headers: { cookie } }), () =>
    withRevalidation(() =>
      withResponseDraft(async ({ taken }) => {
        let outcome: Outcome

        try {
          const result = await withCache(run)

          outcome = result.validationErrors
            ? { errors: result.validationErrors }
            : result.serverError !== undefined
              ? { refused: result.serverError }
              : { data: result.data }
        } catch (error) {
          if (!isRedirectSignal(error)) throw error
          outcome = { to: (error as { location: string }).location }
        }

        return { outcome, cookies: taken().getSetCookie() }
      }),
    ),
  )
}

/** The cookies a browser would send back. */
const jar = (set: string[], before = '') => {
  const all = new Map(
    before
      .split('; ')
      .filter(Boolean)
      .map((pair) => pair.split('=', 2) as [string, string]),
  )

  for (const cookie of set) {
    const [pair] = cookie.split(';')
    const at = pair!.indexOf('=')

    all.set(pair!.slice(0, at), pair!.slice(at + 1))
  }

  return [...all].map(([name, value]) => `${name}=${value}`).join('; ')
}

const form = (fields: Record<string, string>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(fields)) data.set(name, value)

  return data
}

/** A visit to a url, with these cookies. */
const visit = <T,>(url: string, run: () => Promise<T>, cookie = '') =>
  withRequest(new Request(`http://panel.test${url}`, { headers: { cookie } }), () => withCache(run))

async function outcomeOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    return { value: await run() }
  } catch (error) {
    if (isRedirectSignal(error)) return { to: (error as { location: string }).location }
    if (isNotFoundSignal(error)) return { notFound: true }

    throw error
  }
}

/** Into a Suspense boundary to the component the panel drew there, and call it. */
async function body(element: ReactElement, name: string): Promise<unknown> {
  let found: ReactElement = element

  while (typeof found.type !== 'function' || (found.type as { name?: string }).name !== name) {
    found = (found.props as { children: ReactElement }).children
  }

  return (found.type as (props: unknown) => Promise<unknown>)(found.props)
}

/** What the login page drew: its form's props. */
async function signInProps(page: Promise<unknown>): Promise<SignInProps> {
  let drawn = (await page) as ReactElement<{ children: unknown }>

  while (drawn.type !== theme.Page) drawn = drawn.props.children as ReactElement<{ children: unknown }>

  return (drawn.props.children as ReactElement<SignInProps>).props
}

const loginPage = (setup: ReturnType<typeof setUp>, search = '', cookie = '') =>
  visit(
    `${setup.login}${search}`,
    () =>
      outcomeOf(() =>
        signInProps(
          body(
            (setup.panel.Login as (props: unknown) => ReactElement)({
              searchParams: Promise.resolve(new URLSearchParams(search)),
            }),
            'LoginBody',
          ),
        ),
      ),
    cookie,
  )

/** An account registered through the panel's own page, and its session cookie. */
async function registered(setup: ReturnType<typeof setUp>, email = 'ada@press.test') {
  const { cookies } = await posted(() =>
    actions.registerAccount(
      setup.login,
      form({ name: 'Ada', email, password: 'correct-horse-battery', confirm: 'correct-horse-battery' }),
    ),
  )

  return jar(cookies)
}

/** A TOTP code for a secret, now: RFC 6238 with SHA-1 and 30 seconds, as authenticator apps make it. */
function totp(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''

  for (const char of secret.replace(/=+$/, '').toUpperCase())
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0')

  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)))
  const counter = Buffer.alloc(8)

  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)))

  const hash = createHmac('sha1', key).update(counter).digest()
  const offset = hash[hash.length - 1]! & 0xf

  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

describe('signing in with email and password', () => {
  test('sets the session cookie and lands on the panel', async () => {
    const setup = setUp()

    await registered(setup)

    const { outcome, cookies } = await posted(() =>
      actions.signInWithPassword(setup.login, form({ email: 'ada@press.test', password: 'correct-horse-battery' })),
    )

    expect(outcome).toEqual({ to: setup.path })
    expect(cookies.some((cookie) => cookie.startsWith('better-auth.session_token='))).toBe(true)
  })

  test('goes back to where the visitor was going', async () => {
    const setup = setUp()

    await registered(setup)

    const { outcome } = await posted(() =>
      actions.signInWithPassword(
        setup.login,
        form({ email: 'ada@press.test', password: 'correct-horse-battery', to: `${setup.path}/orders?page=2` }),
      ),
    )

    expect(outcome).toEqual({ to: `${setup.path}/orders?page=2` })
  })

  test('a bad password is a field error under the email, and sets nothing', async () => {
    const setup = setUp()

    await registered(setup)

    const { outcome, cookies } = await posted(() =>
      actions.signInWithPassword(setup.login, form({ email: 'ada@press.test', password: 'wrong-password-here' })),
    )

    expect(outcome).toEqual({ errors: { email: ['These credentials do not match our records.'] } })
    expect(
      cookies.filter((cookie) => cookie.startsWith('better-auth.session_token=') && !cookie.includes('Max-Age=0')),
    ).toEqual([])
  })

  test('an unsafe return path is ignored: the visitor lands on the panel', async () => {
    const setup = setUp()

    await registered(setup)

    for (const to of ['//evil.test/x', 'https://evil.test', '/\\evil.test', 'javascript:alert(1)']) {
      const { outcome } = await posted(() =>
        actions.signInWithPassword(
          setup.login,
          form({ email: 'ada@press.test', password: 'correct-horse-battery', to }),
        ),
      )

      expect(outcome).toEqual({ to: setup.path })
    }
  })

  test('the app limit refuses with 429 before Better Auth is asked', async () => {
    const asked: unknown[] = []
    const auth = makeAuth()
    const panel = definePanel({
      theme,
      path: '/limited',
      resources: [],
      auth,
      login: '/limited-login',
      signInLimit: { attempt: (attempt) => (asked.push(attempt), 30) },
    })

    expect(panel.Login).toBeFunction()

    const { outcome } = await posted(() =>
      actions.signInWithPassword('/limited-login', form({ email: 'ada@press.test', password: 'whatever-it-is' })),
    )

    expect(outcome).toEqual({ refused: 'Too many attempts. Try again in 30 seconds.' })
    expect(asked).toEqual([{ kind: 'sign-in', email: 'ada@press.test', ip: null }])
  })
})

describe("Better Auth's own sign-in endpoints", () => {
  const warned = (run: () => void): string[] => {
    const said: string[] = []
    const warn = console.warn

    console.warn = (message: string) => void said.push(message)
    try {
      run()
    } finally {
      console.warn = warn
    }

    return said
  }

  test.each([
    ['none said', {}],
    ['one with no store', { signInLimit: {} }],
    ['a store that counts nothing', { signInLimit: { store: {} } }],
  ])('auth with no signInLimit throws, rather than leave passwords to be guessed: %s', (_, given) => {
    expect(() =>
      definePanel({ theme, path: '/unlimited', resources: [], auth: makeAuth(), login: true, ...given } as never),
    ).toThrow(/needs a signInLimit[\s\S]*memoryStore\(\)[\s\S]*Cloudflare Workers/)
  })

  test('left answering over HTTP beside a panel with a signInLimit, definePanel refuses, naming each', () => {
    expect(() =>
      definePanel({
        theme,
        path: '/doors-limited',
        resources: [],
        auth: makeAuth({ open: true, twoFactor: true }),
        login: true,
        signInLimit: { attempt: () => 0 },
      }),
    ).toThrow(
      "[press] Better Auth still answers /sign-in/email, /two-factor/verify-totp, /two-factor/verify-backup-code over HTTP, a way in beside the panel's sign-in pages: add them to betterAuth({ disabledPaths: ['/sign-in/email', '/two-factor/verify-totp', '/two-factor/verify-backup-code'] })",
    )
  })

  test('with signInLimit: false, they are a warning naming each, for a page the panel has', () => {
    const said = warned(() =>
      definePanel({
        signInLimit: false,
        theme,
        path: '/doors-open',
        resources: [],
        auth: makeAuth({ open: true }),
        login: true,
        register: true,
      }),
    )

    expect(said).toEqual([expect.stringContaining("disabledPaths: ['/sign-in/email', '/sign-up/email']")])
  })

  test('off, nothing is said, and the panel still signs in through auth.api while HTTP answers 404', async () => {
    const auth = makeAuth()
    const said = warned(() =>
      definePanel({
        theme,
        path: '/doors-shut',
        resources: [],
        auth,
        login: true,
        register: true,
        signInLimit: { attempt: () => 0 },
      }),
    )

    expect(said).toEqual([])

    const { cookies } = await posted(() =>
      actions.registerAccount(
        '/doors-shut/login',
        form({
          name: 'Ada',
          email: 'shut@press.test',
          password: 'correct-horse-battery',
          confirm: 'correct-horse-battery',
        }),
      ),
    )

    expect(cookies.some((cookie) => cookie.startsWith('better-auth.session_token='))).toBe(true)

    const http = await auth.handler(
      new Request('http://panel.test/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'shut@press.test', password: 'correct-horse-battery' }),
      }),
    )

    expect(http.status).toBe(404)
  })
})

describe('signing up, and back from a provider', () => {
  test('a new account goes where the visitor was going', async () => {
    const setup = setUp()

    const { outcome } = await posted(() =>
      actions.registerAccount(
        setup.login,
        form({
          name: 'Ada',
          email: 'going@press.test',
          password: 'correct-horse-battery',
          confirm: 'correct-horse-battery',
          to: `${setup.path}/orders?page=2`,
        }),
      ),
    )

    expect(outcome).toEqual({ to: `${setup.path}/orders?page=2` })
  })

  test('an unsafe one is dropped: the panel, as before', async () => {
    const setup = setUp()

    const { outcome } = await posted(() =>
      actions.registerAccount(
        setup.login,
        form({
          name: 'Ada',
          email: 'unsafe@press.test',
          password: 'correct-horse-battery',
          confirm: 'correct-horse-battery',
          to: '//evil.test',
        }),
      ),
    )

    expect(outcome).toEqual({ to: setup.path })
  })

  test("the sign-up page carries the login page's to", async () => {
    const setup = setUp()
    const page = (await visit(`${setup.register}?to=%2Fdesk`, () =>
      body(
        (setup.panel.Register as (props: unknown) => ReactElement)({
          searchParams: Promise.resolve(new URLSearchParams('to=/desk')),
        }),
        'RegisterBody',
      ),
    )) as ReactElement<{ children: ReactElement }>
    let drawn: ReactElement<{ children: unknown }> = page

    while (drawn.type !== theme.Page) drawn = drawn.props.children as ReactElement<{ children: unknown }>

    const props = (drawn.props.children as ReactElement<SignUpProps>).props

    expect(props.to).toBe('/desk')
    expect(props.login).toBe(`${setup.login}?to=%2Fdesk`)
  })

  test('a new account made by a provider goes where the visitor was going, and an error comes back to the login page with it', async () => {
    const backs: unknown[] = []
    const auth = makeAuth({ google: true })

    Object.assign(auth.api, {
      signInSocial: async ({ body }: { body: unknown }) => (backs.push(body), { url: 'https://google.test/authorize' }),
    })
    definePanel({ signInLimit: false, theme, path: '/oauth-desk', resources: [], auth, login: true })

    expect(
      (
        await posted(() =>
          actions.signInWithProvider('/oauth-desk/login', 'google', form({ to: '/oauth-desk/orders' })),
        )
      ).outcome,
    ).toEqual({ to: 'https://google.test/authorize' })
    expect((await posted(() => actions.signInWithProvider('/oauth-desk/login', 'google', form({})))).outcome).toEqual({
      to: 'https://google.test/authorize',
    })
    expect(backs).toEqual([
      {
        provider: 'google',
        callbackURL: '/oauth-desk/orders',
        newUserCallbackURL: '/oauth-desk/orders',
        errorCallbackURL: '/oauth-desk/login?to=%2Foauth-desk%2Forders',
      },
      {
        provider: 'google',
        callbackURL: '/oauth-desk',
        newUserCallbackURL: '/oauth-desk',
        errorCallbackURL: '/oauth-desk/login',
      },
    ])
  })

  test.each([
    ['account_not_linked', 'oauthNotLinked'],
    ['access_denied', 'oauthCancelled'],
    ['signup_disabled', 'oauthSignUpClosed'],
    ['email_not_found', 'oauthNoEmail'],
    ['state_mismatch', 'oauthFailed'],
    ['<b>your account is locked, call 555</b>', 'oauthFailed'],
  ])("?error=%s is said on the login page as the panel's %s", async (code, key) => {
    const setup = setUp()
    const { value } = (await loginPage(setup, `?${new URLSearchParams({ error: code })}`)) as { value: SignInProps }

    expect(value.error).toBe(english[key as keyof typeof english] as string)
  })

  test('no error, nothing said', async () => {
    const { value } = (await loginPage(setUp())) as { value: SignInProps }

    expect(value.error).toBeUndefined()
  })

  test("each provider button has the theme's mark", async () => {
    const setup = setUp()
    const { value } = (await loginPage(setup)) as { value: SignInProps }
    const button = value.providers![0]!

    expect(button.id).toBe('google')
    expect((button.icon as ReactElement<{ id: string; label: string }>).props).toEqual({
      id: 'google',
      label: 'Google',
    })
  })
})

describe('a passkey sign-in', () => {
  test("tells the limit it succeeded, as a password's does", async () => {
    const told: unknown[] = []
    const auth = makeAuth({ passkeys: true })

    // The browser's half is a signature only an authenticator can make.
    Object.assign(auth.api, { verifyPasskeyAuthentication: async () => ({ session: {} }) })
    definePanel({
      theme,
      path: '/keyed',
      resources: [],
      auth,
      login: true,
      signInLimit: { attempt: () => 0, succeeded: (attempt) => void told.push(attempt) },
    })

    expect((await posted(() => actions.signInWithPasskey('/keyed/login', { response: {} }))).outcome).toEqual({
      to: '/keyed',
    })
    expect(told).toEqual([{ kind: 'passkey', email: null, ip: null }])
  })
})

describe('panel.act.signIn', () => {
  test("posts the sign-in pages' actions as their forms do, a redirect answered", async () => {
    const setup = setUp()

    await registered(setup)

    const signedIn = await posted(async () => ({
      data: await setup.panel.act.signIn.password({ email: 'ada@press.test', password: 'correct-horse-battery' }),
    }))

    expect(signedIn.outcome).toEqual({ data: { redirected: setup.path } })
    expect(signedIn.cookies.some((cookie) => cookie.startsWith('better-auth.session_token='))).toBe(true)

    const wrong = await posted(async () => ({
      data: await setup.panel.act.signIn.password({ email: 'ada@press.test', password: 'not-the-password' }),
    }))

    expect(wrong.outcome).toEqual({
      data: expect.objectContaining({ validationErrors: { email: ['These credentials do not match our records.'] } }),
    })

    const joined = await posted(async () => ({
      data: await setup.panel.act.signIn.register({
        name: 'Grace',
        email: 'grace@press.test',
        password: 'correct-horse-battery',
        to: `${setup.path}/orders`,
      }),
    }))

    expect(joined.outcome).toEqual({ data: { redirected: `${setup.path}/orders` } })
  })

  test('a panel with no login page has none to post to', async () => {
    const panel = definePanel({
      signInLimit: false,
      theme: bare,
      path: '/no-act',
      resources: [],
      auth: makeAuth(),
      login: false,
    })

    await expect(panel.act.signIn.password({ email: 'a@b.test', password: 'x' })).rejects.toThrow(
      /\[press\] panel.act.signIn posts to the sign-in pages' actions, and this panel has no login page/,
    )
  })
})

describe('the return path', () => {
  test('a same-site path is kept, with its search', () => {
    expect(safeReturn('/admin/orders?page=2')).toBe('/admin/orders?page=2')
  })

  test('another site, however spelt, is not', () => {
    for (const to of [
      '//evil.test',
      '/\\evil.test',
      'https://evil.test/admin',
      'evil.test',
      '/\t/evil.test',
      '/\n/evil.test',
      '',
    ])
      expect(safeReturn(to)).toBeNull()
  })
})

describe('registering', () => {
  test('signs the new account in and lands on the panel', async () => {
    const setup = setUp()
    const { outcome, cookies } = await posted(() =>
      actions.registerAccount(
        setup.login,
        form({
          name: 'Ada',
          email: 'ada@press.test',
          password: 'correct-horse-battery',
          confirm: 'correct-horse-battery',
        }),
      ),
    )

    expect(outcome).toEqual({ to: setup.path })
    expect(cookies.some((cookie) => cookie.startsWith('better-auth.session_token='))).toBe(true)
  })

  test('with tenancy.register, lands on the page that creates a tenant', async () => {
    const setup = setUp({ tenancy: true })
    const { outcome } = await posted(() =>
      actions.registerAccount(
        setup.login,
        form({
          name: 'Ada',
          email: 'ada@press.test',
          password: 'correct-horse-battery',
          confirm: 'correct-horse-battery',
        }),
      ),
    )

    expect(outcome).toEqual({ to: setup.teams })
  })

  test('an email already taken, and passwords that differ, are field errors', async () => {
    const setup = setUp()

    await registered(setup)

    expect(
      (
        await posted(() =>
          actions.registerAccount(
            setup.login,
            form({
              name: 'Ada',
              email: 'ada@press.test',
              password: 'correct-horse-battery',
              confirm: 'correct-horse-battery',
            }),
          ),
        )
      ).outcome,
    ).toEqual({ errors: { email: ['An account with this email already exists.'] } })
    expect(
      (
        await posted(() =>
          actions.registerAccount(
            setup.login,
            form({ name: 'Ada', email: 'bo@press.test', password: 'one-password', confirm: 'another' }),
          ),
        )
      ).outcome,
    ).toEqual({ errors: { confirm: ['The passwords do not match.'] } })
  })
})

describe('two-factor', () => {
  test('a user with it on is sent to the challenge, then signed in by a code', async () => {
    const setup = setUp()
    let cookie = await registered(setup)

    // Turned on from the security page: the secret, then the first code.
    const enabled = await posted(
      () => actions.enableTwoFactor(setup.path, form({ password: 'correct-horse-battery' })),
      cookie,
    )
    const { secret, recoveryCodes } = (enabled.outcome as { data: { secret: string; recoveryCodes: string[] } }).data

    expect(recoveryCodes.length).toBeGreaterThan(0)
    cookie = jar(enabled.cookies, cookie)
    expect(
      (await posted(() => actions.confirmTwoFactor(setup.path, form({ code: totp(secret) })), cookie)).outcome,
    ).toEqual({
      to: `${setup.path}/security`,
    })

    // Signing in again stops at the challenge, with no session yet.
    const first = await posted(() =>
      actions.signInWithPassword(
        setup.login,
        form({ email: 'ada@press.test', password: 'correct-horse-battery', to: `${setup.path}/orders` }),
      ),
    )

    expect(first.outcome).toEqual({
      to: `${setup.login}?step=two-factor&to=${encodeURIComponent(`${setup.path}/orders`)}`,
    })

    const challenge = jar(first.cookies)

    expect(
      (await posted(() => actions.verifyTwoFactor(setup.login, form({ code: '000000' })), challenge)).outcome,
    ).toEqual({
      errors: { code: ['That code is not right.'] },
    })

    const second = await posted(
      () => actions.verifyTwoFactor(setup.login, form({ code: totp(secret), to: `${setup.path}/orders` })),
      challenge,
    )

    expect(second.outcome).toEqual({ to: `${setup.path}/orders` })
    expect(
      second.cookies.some((each) => each.startsWith('better-auth.session_token=') && !each.includes('Max-Age=0')),
    ).toBe(true)

    // A recovery code works once in its place.
    const again = await posted(() =>
      actions.signInWithPassword(setup.login, form({ email: 'ada@press.test', password: 'correct-horse-battery' })),
    )
    const recovered = await posted(
      () => actions.verifyTwoFactor(setup.login, form({ code: recoveryCodes[0]!, method: 'recovery' })),
      jar(again.cookies),
    )

    expect(recovered.outcome).toEqual({ to: setup.path })
  })

  test('the challenge with no sign-in behind it starts again', async () => {
    const setup = setUp()

    expect((await posted(() => actions.verifyTwoFactor(setup.login, form({ code: '123456' })))).outcome).toEqual({
      to: setup.login,
    })
  })
})

describe('OAuth', () => {
  test("the action sends the visitor to the provider's url", async () => {
    const setup = setUp()
    const { outcome } = await posted(() => actions.signInWithProvider(setup.login, 'google', form({})))
    const to = new URL((outcome as { to: string }).to)

    expect(to.origin).toBe('https://accounts.google.com')
    expect(to.searchParams.get('client_id')).toBe('dummy-id')
    expect(to.searchParams.get('redirect_uri')).toBe('http://panel.test/api/auth/callback/google')
  })

  test('a provider the panel did not turn on is refused', async () => {
    const setup = setUp()

    expect((await posted(() => actions.signInWithProvider(setup.login, 'github', form({})))).outcome).toEqual({
      refused: '[press] not allowed',
    })
  })
})

describe('a password forgotten', () => {
  test('mails a link through the app, and answers the same for an unknown email', async () => {
    const setup = setUp()

    await registered(setup, 'reset@press.test')
    sent.length = 0

    expect(
      (await posted(() => actions.requestPasswordReset(setup.login, form({ email: 'reset@press.test' })))).outcome,
    ).toEqual({
      to: setup.login,
    })
    expect(
      (await posted(() => actions.requestPasswordReset(setup.login, form({ email: 'nobody@press.test' })))).outcome,
    ).toEqual({
      to: setup.login,
    })
    expect(sent.map((each) => each.email)).toEqual(['reset@press.test'])

    const token = sent[0]!.url.split('/reset-password/')[1]!.split('?')[0]!

    expect(
      (
        await posted(() =>
          actions.resetPassword(
            setup.login,
            form({ token, password: 'a-brand-new-password', confirm: 'a-brand-new-password' }),
          ),
        )
      ).outcome,
    ).toEqual({ to: setup.login })
    expect(
      (
        await posted(() =>
          actions.signInWithPassword(
            setup.login,
            form({ email: 'reset@press.test', password: 'a-brand-new-password' }),
          ),
        )
      ).outcome,
    ).toEqual({ to: setup.path })
  })
})

describe('the panel', () => {
  test('a visitor not signed in is sent to the login page, with where they were going', async () => {
    const setup = setUp()

    expect(await visit(`${setup.path}/orders?page=2`, () => outcomeOf(() => setup.panel.middleware({})))).toEqual({
      to: `${setup.login}?to=${encodeURIComponent(`${setup.path}/orders?page=2`)}`,
    })
  })

  test('a signed-in visitor is let in, and the menu shows them and the security page', async () => {
    const setup = setUp()
    const cookie = await registered(setup)

    expect(await visit(setup.path, () => outcomeOf(() => setup.panel.middleware({})), cookie)).toEqual({
      value: undefined,
    })

    const shell = (setup.panel.Layout as (props: unknown) => ReactElement<{ user: ReactElement }>)({ children: null })
    const menu = (await visit(setup.path, () => body(shell.props.user, 'User'), cookie)) as ReactElement<UserMenuProps>

    expect(menu.props.user).toEqual({ name: 'Ada', email: 'ada@press.test' })
    expect(menu.props.security).toEqual({ href: `${setup.path}/security`, label: 'Security' })
    expect(menu.props.signOut).toBeFunction()
  })

  test("the app's own authorize still applies after signed in", async () => {
    const setup = setUp({ authorize: () => false })
    const cookie = await registered(setup)

    expect(await visit(setup.path, () => outcomeOf(() => setup.panel.middleware({})), cookie)).toEqual({
      notFound: true,
    })
  })

  test('the login page sends a signed-in visitor on, and offers each method to one who is not', async () => {
    const setup = setUp()
    const cookie = await registered(setup)

    expect(await loginPage(setup, '?to=%2Fadmin', cookie)).toEqual({ to: '/admin' })

    const { value } = (await loginPage(setup, '?to=%2F%2Fevil.test')) as { value: SignInProps }

    expect(value.to).toBeNull()
    expect(value.password?.forgot).toBe(setup.reset)
    expect(value.register).toBe(setup.register)
    expect(value.providers?.map((provider) => provider.label)).toEqual(['Continue with Google'])
    expect(value.passkey).toBeUndefined()
  })

  test('signing out lands on the login page', async () => {
    const setup = setUp()
    const cookie = await registered(setup)
    const { signOut } = await import('../src/admin/actions')

    expect((await posted(() => signOut(setup.path), cookie)).outcome).toEqual({ to: setup.login })
  })
})

describe('a panel without auth', () => {
  test('keeps its own authorize, user and sign-out, and no security page', async () => {
    const out: string[] = []
    const panel = definePanel({
      theme: bare,
      path: '/plain',
      resources: [],
      authorize: () => true,
      user: () => ({ name: 'Api User' }),
      signOut: () => void out.push('out'),
    })

    expect(await visit('/plain', () => outcomeOf(() => panel.middleware({})))).toEqual({ value: undefined })
    expect(await visit('/plain/security', () => outcomeOf(() => panel.middleware({})))).toEqual({ notFound: true })

    const shell = (panel.Layout as (props: unknown) => ReactElement<{ user: ReactElement }>)({ children: null })
    const menu = (await visit('/plain', () => body(shell.props.user, 'User'))) as ReactElement<UserMenuProps>

    expect(menu.props.user).toEqual({ name: 'Api User' })
    expect(menu.props.security).toBeUndefined()

    const { signOut } = await import('../src/admin/actions')

    expect((await posted(() => signOut('/plain'))).outcome).toEqual({ to: '/' })
    expect(out).toEqual(['out'])
  })

  test('a page that is not there says so: its Login is a 404', async () => {
    const panel = definePanel({ theme: bare, path: '/plain2', resources: [] })

    expect(
      await visit('/x', () =>
        outcomeOf(() =>
          body((panel.Login as (props: unknown) => ReactElement)({ searchParams: Promise.resolve({}) }), 'LoginBody'),
        ),
      ),
    ).toEqual({ notFound: true })
  })
})

describe('a panel handed the betterAuth() instance', () => {
  const at = (more: Record<string, unknown> = {}) =>
    definePanel({
      signInLimit: false,
      theme,
      path: `/ba${++panels}`,
      resources: [],
      auth: makeAuth(),
      login: `/ba-login${panels}`,
      ...more,
    } as never)

  test('the ways in are what Better Auth has on', () => {
    const plain = definePanel({
      signInLimit: false,
      theme,
      path: '/derived-plain',
      resources: [],
      auth: makeAuth(),
      login: '/derived-plain-login',
    })
    const all = definePanel({
      signInLimit: false,
      theme,
      path: '/derived-all',
      resources: [],
      auth: makeAuth({ twoFactor: true, passkeys: true, google: true }),
      login: '/derived-all-login',
    })
    const handle = (path: string) => panelAt(path)!.auth!

    expect(plain.Login).toBeFunction()
    expect(handle('/derived-plain').signIn).toBeFunction()
    expect(handle('/derived-plain').passkeys).toBeUndefined()
    expect(handle('/derived-plain').twoFactor).toBeUndefined()
    expect(handle('/derived-plain').oauth).toBeUndefined()
    expect(all.Security).toBeFunction()
    expect(handle('/derived-all').passkeys).toBeObject()
    expect(handle('/derived-all').twoFactor).toBeObject()
    expect(handle('/derived-all').oauth?.providers).toEqual([{ id: 'google', label: 'Google' }])
  })

  test('signInExcept leaves out one Better Auth has on', () => {
    definePanel({
      signInLimit: false,
      theme,
      path: '/derived-except',
      resources: [],
      auth: makeAuth({ passkeys: true, google: true }),
      login: '/derived-except-login',
      signInExcept: ['passkeys', 'oauth'],
    })

    expect(panelAt('/derived-except')!.auth!.passkeys).toBeUndefined()
    expect(panelAt('/derived-except')!.auth!.oauth).toBeUndefined()
    expect(panelAt('/derived-except')!.auth!.signIn).toBeFunction()
  })

  test.each([
    ['a trailing slash', { login: '/login/' }, /login is where the app mounted panel\.Login/],
    [
      'a register page with sign-up disabled',
      { auth: makeAuth({ signUp: false }), register: '/no-signup' },
      /disableSignUp/,
    ],
    [
      'a login page with no way in',
      {
        auth: betterAuth({
          baseURL: 'http://panel.test',
          secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
          database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
          logger: { disabled: true },
          plugins: [rscKitCookies()],
        }),
      },
      /no way in: enable emailAndPassword/,
    ],
    [
      'rscKitCookies missing',
      {
        auth: betterAuth({
          baseURL: 'http://panel.test',
          secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
          database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
          emailAndPassword: { enabled: true },
          logger: { disabled: true },
        }),
      },
      /rscKitCookies\(\) from '@rsc-kit\/core\/better-auth' LAST/,
    ],
    [
      'rscKitCookies not last',
      {
        auth: betterAuth({
          baseURL: 'http://panel.test',
          secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
          database: memoryAdapter({ user: [], session: [], account: [], verification: [], twoFactor: [] }),
          emailAndPassword: { enabled: true },
          logger: { disabled: true },
          plugins: [rscKitCookies(), twoFactorPlugin()],
        }),
      },
      /not last: move it to the end/,
    ],
    [
      'a reset page without sendResetPassword',
      {
        auth: betterAuth({
          baseURL: 'http://panel.test',
          secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
          database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
          emailAndPassword: { enabled: true },
          logger: { disabled: true },
          plugins: [rscKitCookies()],
        }),
        resetPassword: '/no-mail',
      },
      /sendResetPassword/,
    ],
    ['an unknown signInExcept', { signInExcept: ['magic-link'] }, /signInExcept takes/],
    ['pages without auth', { auth: undefined }, /give auth too/],
  ])('%s fails at definePanel with [press]', (_, more, said) => {
    expect(() => at(more)).toThrow(said as RegExp)
    expect(() => at(more)).toThrow(/^\[press\]/)
  })

  test('true mounts each page under the panel', () => {
    const panel = definePanel({
      signInLimit: false,
      theme,
      path: '/inside',
      resources: [],
      auth: makeAuth(),
      login: true,
      register: true,
      resetPassword: true,
    })

    expect(panelAt('/inside').auth!.pages).toEqual({
      login: '/inside/login',
      register: '/inside/register',
      resetPassword: '/inside/reset-password',
    })
    expect(panel.Login).toBeFunction()
  })

  test('auth has a login page unless login: false; the others are off until given', () => {
    definePanel({ signInLimit: false, theme, path: '/by-default', resources: [], auth: makeAuth() })
    definePanel({ signInLimit: false, theme: bare, path: '/none-here', resources: [], auth: makeAuth(), login: false })

    expect(panelAt('/by-default').auth!.pages).toEqual({ login: '/by-default/login' })
    expect(panelAt('/none-here').auth!.pages).toEqual({})
    expect(() =>
      definePanel({ signInLimit: false, theme, path: '/[team]/desk', resources: [], auth: makeAuth() }),
    ).toThrow(/give it a path of its own - '\/login', say/)
  })

  test.each([
    ["a resource's url", '/clash/orders', /login page \/clash\/orders is the orders resource's url/],
    ["the dashboard's", '/clash', /login page \/clash is the dashboard's url/],
    ["the security page's", '/clash/security', /the panel's security page's url/],
  ])('a sign-in page at %s fails at definePanel', (_, login, said) => {
    expect(() =>
      definePanel({
        signInLimit: false,
        theme,
        path: '/clash',
        resources: [
          defineResource<{ id: number; name: string }>()({
            name: 'orders',
            key: 'id',
            title: 'name',
            source: memorySource([], 'id', (id, values: { name: string }) => ({ id, ...values })),
            table: (col) => [col.text('name')],
            form: z.object({ name: z.string() }),
          }),
        ],
        auth: makeAuth({ twoFactor: true }),
        login,
      }),
    ).toThrow(said)
  })

  test('true under a panel whose path names a tenant fails at definePanel', () => {
    expect(() =>
      definePanel({ signInLimit: false, theme, path: '/[team]/desk', resources: [], auth: makeAuth(), login: true }),
    ).toThrow(
      /\[press\] definePanel's login: true - what auth gives a panel unless you say - would put it under \/\[team\]\/desk/,
    )
  })

  test('a theme with no sign-in pages fails at definePanel', () => {
    expect(() =>
      definePanel({
        signInLimit: false,
        theme: bare,
        path: '/themeless',
        resources: [],
        auth: makeAuth(),
        login: '/themeless-login',
      }),
    ).toThrow(/draws no sign-in pages/)
  })
})

describe('panel.auth and panel.guest', () => {
  const underPanel = () => {
    const n = ++panels
    const path = `/desk${n}`
    const panel = definePanel({
      signInLimit: false,
      theme,
      path,
      resources: [],
      auth: makeAuth({ twoFactor: false }),
      login: true,
      register: true,
      resetPassword: true,
    })

    return { panel, path, login: `${path}/login`, register: `${path}/register`, reset: `${path}/reset-password` }
  }

  test('auth sends a visitor not signed in to sign in, with where they were going', async () => {
    const { panel, path, login } = underPanel()

    expect(await visit('/reports?year=2026', () => outcomeOf(() => panel.auth()))).toEqual({
      to: `${login}?to=${encodeURIComponent('/reports?year=2026')}`,
    })
    expect(path).toBeString()
  })

  test('auth lets a signed-in visitor through, and guest sends them where they were going', async () => {
    const { panel, path, login } = underPanel()
    const cookie = await registered({ login } as ReturnType<typeof setUp>)

    expect(await visit('/reports', () => outcomeOf(() => panel.auth()), cookie)).toEqual({ value: undefined })
    expect(await visit(login, () => outcomeOf(() => panel.guest()), cookie)).toEqual({ to: path })
    expect(
      await visit(
        `${login}?to=${encodeURIComponent(`${path}/orders?page=2`)}`,
        () => outcomeOf(() => panel.guest()),
        cookie,
      ),
    ).toEqual({ to: `${path}/orders?page=2` })
    expect(
      await visit(`${login}?to=${encodeURIComponent('//evil.test')}`, () => outcomeOf(() => panel.guest()), cookie),
    ).toEqual({ to: path })
  })

  test('guest lets a visitor not signed in through, to every sign-in page', async () => {
    const { panel, login, register, reset } = underPanel()

    for (const page of [login, `${login}?step=two-factor`, register, `${reset}?token=abc`])
      expect(await visit(page, () => outcomeOf(() => panel.guest()))).toEqual({ value: undefined })
  })

  test("an action posted by a signed-in visitor to a guest page is redirected, as the page's visit is", async () => {
    const { panel, path, login } = underPanel()
    const cookie = await registered({ login } as ReturnType<typeof setUp>)
    const action = (run: () => Promise<unknown>) =>
      withRequest(
        new Request(`http://panel.test${login}`, { method: 'POST', headers: { cookie, 'x-rsc-action': 'sign-in' } }),
        () => withCache(run),
      )

    expect(await action(() => outcomeOf(() => panel.guest()))).toEqual({ to: path })
  })

  test("a sign-in page behind the panel's own guard fails loudly, naming the route groups, not a redirect loop", async () => {
    const { panel, path, login } = underPanel()

    for (const guard of [() => panel.middleware({}), () => panel.auth()])
      await expect(visit(login, () => outcomeOf(guard))).rejects.toThrow(
        new RegExp(`\\[press\\] ${login} is a sign-in page .*src/app${path}/\\(panel\\)/.*src/app${path}/\\(auth\\)/`),
      )
  })

  test('auth with no login page turns the visitor away', async () => {
    const panel = definePanel({
      signInLimit: false,
      theme: bare,
      path: '/gated',
      resources: [],
      auth: makeAuth(),
      login: false,
    })

    expect(await visit('/reports', () => outcomeOf(() => panel.auth()))).toEqual({ notFound: true })
  })

  test('a panel with no auth has neither guard to give', async () => {
    const panel = definePanel({ theme: bare, path: '/open', resources: [] })

    await expect(panel.auth()).rejects.toThrow(/\[press\] panel.auth asks who is signed in, and this panel has no auth/)
    await expect(panel.guest()).rejects.toThrow(/\[press\] panel.guest/)
  })
})

describe('a panel already protected, with no login pages', () => {
  // A gateway in front - a proxy, SSO - says who in a header.
  const user = async () => {
    const name = (await headers()).get('x-signed-in-as')

    return name ? { name } : null
  }
  const panel = definePanel({
    theme: bare,
    path: '/behind',
    resources: [],
    authorize: async () => (await user()) !== null,
    user,
  })

  test('a signed-in visitor is let in and shown in the menu, with no sign-out and no security page', async () => {
    const signed = (run: () => Promise<unknown>) =>
      withRequest(new Request('http://panel.test/behind', { headers: { 'x-signed-in-as': 'Ada' } }), () =>
        withCache(run),
      )

    expect(await signed(() => outcomeOf(() => panel.middleware({})))).toEqual({ value: undefined })

    const shell = (panel.Layout as (props: unknown) => ReactElement<{ user: ReactElement }>)({ children: null })
    const menu = (await signed(() => body(shell.props.user, 'User'))) as ReactElement<UserMenuProps>

    expect(menu.props.user).toEqual({ name: 'Ada' })
    expect(menu.props.signOut).toBeUndefined()
    expect(menu.props.security).toBeUndefined()
  })

  test('a visitor not signed in is turned away, not redirected: there is no login page to send them to', async () => {
    expect(await visit('/behind', () => outcomeOf(() => panel.middleware({})))).toEqual({ notFound: true })
  })

  test('its Login is a 404', async () => {
    expect(
      await visit('/x', () =>
        outcomeOf(() =>
          body((panel.Login as (props: unknown) => ReactElement)({ searchParams: Promise.resolve({}) }), 'LoginBody'),
        ),
      ),
    ).toEqual({ notFound: true })
  })
})

describe("a panel's auth is a betterAuth() instance", () => {
  test.each([
    ['an object of its own', { user: () => null, signIn: () => undefined }],
    ['nothing in it', {}],
  ])('%s fails at definePanel, naming what to give instead', (_, auth) => {
    expect(() =>
      definePanel({
        signInLimit: false,
        theme,
        path: `/checked${++panels}`,
        resources: [],
        auth,
        login: true,
      } as never),
    ).toThrow(/\[press\] definePanel's auth is the app's betterAuth\(\) instance; .* gives authorize, user and signOut/)
  })

  test('a reset page with no login page is refused', () => {
    expect(() =>
      definePanel({
        signInLimit: false,
        theme,
        path: `/checked${++panels}`,
        resources: [],
        auth: makeAuth(),
        login: false,
        resetPassword: true,
      }),
    ).toThrow(/give login too/)
  })
})

describe('the profile page', () => {
  const PASSWORD = 'correct-horse-battery'
  const page = (setup: ReturnType<typeof setUp>, cookie = '') =>
    visit(
      `${setup.path}/profile`,
      () =>
        outcomeOf(async () => {
          const drawn = (await body(
            (setup.panel.Profile as (props: unknown) => ReactElement)({}),
            'ProfileBody',
          )) as ReactElement<{ children: ReactElement<ProfileProps> }>
          const { user, email, password } = drawn.props.children.props

          return { user, email, password: password !== undefined }
        }),
      cookie,
    )
  const signIn = (setup: ReturnType<typeof setUp>, email: string, password: string) =>
    posted(() => actions.signInWithPassword(setup.login, form({ email, password })))

  test('is the visitor, with a form for the password they have, and in their menu', async () => {
    const setup = setUp({ profile: true })
    const cookie = await registered(setup)

    expect(await page(setup, cookie)).toEqual({
      value: { user: { name: 'Ada', email: 'ada@press.test' }, email: false, password: true },
    })

    const shell = (setup.panel.Layout as (props: unknown) => ReactElement<{ user: ReactElement }>)({ children: null })
    const menu = (await visit(setup.path, () => body(shell.props.user, 'User'), cookie)) as ReactElement<UserMenuProps>

    expect(menu.props.profile).toEqual({ href: `${setup.path}/profile`, label: 'Profile' })
  })

  test('not asked for, it is a 404, not in the menu, and its actions are refused', async () => {
    const setup = setUp()
    const cookie = await registered(setup)

    expect(await page(setup, cookie)).toEqual({ notFound: true })
    expect(await visit(`${setup.path}/profile`, () => outcomeOf(() => setup.panel.middleware({})), cookie)).toEqual({
      notFound: true,
    })

    for (const run of [
      () => actions.updateProfile(setup.path, form({ name: 'Eve' })),
      () => actions.changePassword(setup.path, form({ password: PASSWORD, newPassword: 'x', confirm: 'x' })),
    ])
      expect((await posted(run, cookie)).outcome).toHaveProperty('refused')
  })

  test('saves the name, and never an email Better Auth does not let change', async () => {
    const setup = setUp({ profile: true })
    const cookie = await registered(setup)
    const { outcome, cookies } = await posted(
      () => actions.updateProfile(setup.path, form({ name: ' Ada Lovelace ', email: 'eve@press.test' })),
      cookie,
    )

    expect(outcome).toEqual({ to: `${setup.path}/profile` })
    expect(await page(setup, jar(cookies, cookie))).toMatchObject({
      value: { user: { name: 'Ada Lovelace', email: 'ada@press.test' } },
    })
    expect((await posted(() => actions.updateProfile(setup.path, form({ name: ' ' })), cookie)).outcome).toEqual({
      errors: { name: [english.required] },
    })
  })

  test('with changeEmail on, a new email is asked of Better Auth, and the same one is not', async () => {
    const setup = setUp({ profile: true, changeEmail: true })
    const cookie = await registered(setup)

    expect(await page(setup, cookie)).toMatchObject({ value: { email: true } })

    const same = await posted(
      () => actions.updateProfile(setup.path, form({ name: 'Ada', email: 'ADA@press.test' })),
      cookie,
    )

    expect(same.outcome).toEqual({ to: `${setup.path}/profile` })

    const wrong = await posted(() => actions.updateProfile(setup.path, form({ name: 'Ada', email: 'ada' })), cookie)

    expect(wrong.outcome).toEqual({ errors: { email: [english.invalidEmail] } })

    const moved = await posted(
      () => actions.updateProfile(setup.path, form({ name: 'Ada', email: 'countess@press.test' })),
      cookie,
    )

    expect(moved.outcome).toEqual({ to: `${setup.path}/profile` })
    expect((await signIn(setup, 'countess@press.test', PASSWORD)).outcome).toEqual({ to: setup.path })
  })

  test('changes the password for one who knows it, and signs the other sessions out', async () => {
    const setup = setUp({ profile: true, twoFactor: false })
    const cookie = await registered(setup)
    const elsewhere = jar((await signIn(setup, 'ada@press.test', PASSWORD)).cookies)
    const change = (fields: Record<string, string>) =>
      posted(() => actions.changePassword(setup.path, form(fields)), cookie)

    expect(
      (await change({ password: 'not-it-at-all', newPassword: 'new-horse', confirm: 'new-horse' })).outcome,
    ).toEqual({ errors: { password: [english.wrongCredentials] } })
    expect((await change({ password: PASSWORD, newPassword: 'short', confirm: 'short' })).outcome).toEqual({
      errors: { newPassword: [english.passwordTooShort] },
    })
    expect((await change({ password: PASSWORD, newPassword: 'new-horse', confirm: 'other' })).outcome).toEqual({
      errors: { confirm: [english.passwordsDiffer] },
    })

    const { outcome, cookies } = await change({ password: PASSWORD, newPassword: 'new-horse', confirm: 'new-horse' })

    expect(outcome).toEqual({ to: `${setup.path}/profile` })
    // Still signed in here, on a new session; the other browser is not.
    expect(await page(setup, jar(cookies, cookie))).toHaveProperty('value')
    expect(await page(setup, elsewhere)).not.toHaveProperty('value')
    expect((await signIn(setup, 'ada@press.test', 'new-horse')).outcome).toEqual({ to: setup.path })
  })

  describe('where they are signed in', () => {
    const devicesAt = async (setup: ReturnType<typeof setUp>, cookie: string) => {
      const found = (await visit(
        `${setup.path}/profile`,
        () =>
          outcomeOf(async () => {
            const drawn = (await body(
              (setup.panel.Profile as (props: unknown) => ReactElement)({}),
              'ProfileBody',
            )) as ReactElement<{ children: ReactElement<ProfileProps> }>

            return drawn.props.children.props.devices?.list
          }),
        cookie,
      )) as { value: NonNullable<ProfileProps['devices']>['list'] }

      return found.value
    }

    test('lists this browser first, and no token', async () => {
      const setup = setUp({ profile: true, twoFactor: false })
      const cookie = await registered(setup)

      await signIn(setup, 'ada@press.test', PASSWORD)

      const list = await devicesAt(setup, cookie)
      const { internalAdapter } = await setup.auth.$context
      const kept = await internalAdapter.listSessions(
        (await internalAdapter.findUserByEmail('ada@press.test'))!.user.id,
      )

      expect(list.map(({ current }) => current)).toEqual([true, false])
      expect(list[0]!.name).toBe(english.unknownDevice)
      expect(kept).toHaveLength(2)
      for (const { token } of kept) expect(JSON.stringify(list)).not.toContain(token)
    })

    test('is there for one who signed in long ago, whom auth.api.listSessions refuses', async () => {
      const setup = setUp({ profile: true, twoFactor: false })
      const cookie = await registered(setup)
      const { adapter } = await setup.auth.$context

      await adapter.updateMany({
        model: 'session',
        where: [],
        update: { createdAt: new Date(Date.now() - 3 * 86_400_000) },
      })

      expect(await devicesAt(setup, cookie)).toHaveLength(1)
    })

    test('signs out one, then all the others, and stays in here', async () => {
      const setup = setUp({ profile: true, twoFactor: false })
      const cookie = await registered(setup)
      const [phone, tablet, desk] = await Promise.all(
        [1, 2, 3].map(async () => jar((await signIn(setup, 'ada@press.test', PASSWORD)).cookies)),
      )
      const theirs = (await devicesAt(setup, phone!)).find((device) => device.current)!

      expect((await posted(() => actions.signOutDevice(setup.path, theirs.id), cookie)).outcome).toEqual({
        to: `${setup.path}/profile`,
      })
      expect(await page(setup, phone)).not.toHaveProperty('value')
      expect(await page(setup, tablet)).toHaveProperty('value')

      expect((await posted(() => actions.signOutOtherDevices(setup.path), cookie)).outcome).toEqual({
        to: `${setup.path}/profile`,
      })
      expect(await page(setup, tablet)).not.toHaveProperty('value')
      expect(await page(setup, desk)).not.toHaveProperty('value')
      expect(await devicesAt(setup, cookie)).toHaveLength(1)
    })

    test("never signs out someone else's, nor is it there without the page", async () => {
      const setup = setUp({ profile: true, twoFactor: false })
      const ada = await registered(setup)
      const { cookies } = await posted(() =>
        actions.registerAccount(
          setup.login,
          form({ name: 'Eve', email: 'eve@press.test', password: PASSWORD, confirm: PASSWORD }),
        ),
      )
      const [hers] = await devicesAt(setup, ada)

      await posted(() => actions.signOutDevice(setup.path, hers!.id), jar(cookies))
      expect(await page(setup, ada)).toHaveProperty('value')

      const without = setUp()
      const cookie = await registered(without)

      for (const run of [
        () => actions.signOutDevice(without.path, 'any'),
        () => actions.signOutOtherDevices(without.path),
      ])
        expect((await posted(run, cookie)).outcome).toHaveProperty('refused')
    })
  })

  test('needs auth, a theme that draws it, and its url', () => {
    const people = defineResource<{ id: number; name: string }>()({
      name: 'profile',
      key: 'id',
      title: 'name',
      source: memorySource([], 'id', (id, values: { name: string }) => ({ id, ...values })),
      table: (col) => [col.text('name')],
      form: z.object({ name: z.string() }),
    })

    expect(() => definePanel({ theme, path: '/profile-alone', resources: [], profile: true })).toThrow(/give auth too/)
    expect(() =>
      definePanel({
        signInLimit: false,
        theme,
        path: '/profile-named',
        resources: [people],
        auth: makeAuth(),
        profile: true,
      }),
    ).toThrow(/no resource may be named profile/)
    expect(() =>
      definePanel({
        signInLimit: false,
        theme: { ...theme, Profile: undefined } as never,
        path: '/profile-undrawn',
        resources: [],
        auth: makeAuth(),
        profile: true,
      }),
    ).toThrow(/Profile/)
  })
})
