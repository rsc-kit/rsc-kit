// The sign-in pages as shadcn draws them: every password is Base UI's
// Password Field, and every checkbox Base UI's - each still a real input
// under the name the actions read, so a form posts before JavaScript runs.

import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import * as z from 'zod'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { rscKitCookies } from '@rsc-kit/core/better-auth'
import { shadcn } from '../src/shadcn/index'
import { definePanel } from '../src/admin/panel'
import { english } from '../src/admin/messages'
import { Profile, SignIn, SignInPage, SignUp, TwoFactorChallenge } from '../src/shadcn/auth'
import { Bare, BareProviders } from '../src/shadcn/pages'
import { NumberInput } from '../src/shadcn/components/ui/number-input'
import { ProviderIcon } from '../src/shadcn/provider-icons'

const html = (node: ReactNode) =>
  renderToReadableStream(node).then(async (stream) => (await stream.allReady, new Response(stream).text()))
const inputNamed = (page: string, name: string) => new RegExp(`<input[^>]*name="${name}"[^>]*>`).exec(page)?.[0] ?? ''
const action = async () => undefined

describe('the sign-in pages', () => {
  test("sign in: the password is a Password Field with its eye in the panel's words, remember a Base UI checkbox", async () => {
    const page = await html(
      <SignIn
        to={null}
        password={{ action }}
        messages={{ ...english, showPassword: 'Passwort anzeigen', rememberMe: 'Angemeldet bleiben' }}
      />,
    )
    const password = inputNamed(page, 'password')

    expect(password).toContain('type="password"')
    expect(password).toContain('data-slot="input-group-control"')
    expect(password.toLowerCase()).toContain('autocomplete="current-password"')
    expect(password).toContain('required')
    expect(page).toContain('aria-label="Passwort anzeigen"')

    // Base UI's checkbox: a role="checkbox" for the eye, a hidden native one for the form.
    expect(inputNamed(page, 'remember')).toContain('type="checkbox"')
    expect(page).toContain('role="checkbox"')
    expect(page).not.toMatch(/<input[^>]*type="checkbox"[^>]*class="size-4/)
  })

  test('sign up: both passwords are Password Fields', async () => {
    const page = await html(<SignUp to={null} action={action} login="/login" messages={english} />)

    for (const name of ['password', 'confirm']) {
      expect(inputNamed(page, name)).toContain('type="password"')
      expect(inputNamed(page, name)).toContain('data-slot="input-group-control"')
    }
  })

  test("two-factor: trust this device posts as trust, from Base UI's checkbox", async () => {
    const page = await html(<TwoFactorChallenge to={null} action={action} restart="/login" messages={english} />)

    expect(inputNamed(page, 'trust')).toContain('type="checkbox"')
    // The code is a box per digit once JavaScript runs; until then it posts from one input under its name.
    expect(inputNamed(page, 'code').toLowerCase()).toContain('autocomplete="one-time-code"')
    expect(page).not.toContain('data-slot="code-input"')
  })
})

describe('provider buttons', () => {
  test.each(['google', 'github', 'apple', 'facebook', 'microsoft', 'discord'])(
    "%s has its mark, in the button's colour",
    async (id) => {
      const page = await html(<ProviderIcon id={id} label={id} />)

      expect(page).toStartWith('<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"')
    },
  )

  test("any other is its name's first letter", async () => {
    const page = await html(<ProviderIcon id="gitlab" label="GitLab" />)

    expect(page).not.toContain('<svg')
    expect(page).toContain('>G</span>')
  })

  test('the button draws the mark it is handed beside its name', async () => {
    const page = await html(
      <SignIn
        to={null}
        providers={[
          { id: 'google', label: 'Continue with Google', action, icon: <ProviderIcon id="google" label="Google" /> },
        ]}
        messages={english}
      />,
    )

    expect(page).toMatch(/<button[^>]*><svg aria-hidden="true"[\s\S]*?<\/svg>Continue with Google<\/button>/)
  })
})

describe('before the request is read', () => {
  const auth = betterAuth({
    baseURL: 'http://panel.test',
    secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
    database: memoryAdapter({}),
    emailAndPassword: { enabled: true, sendResetPassword: async () => {} },
    disabledPaths: ['/sign-in/email', '/sign-up/email', '/request-password-reset', '/reset-password'],
    logger: { disabled: true },
    plugins: [rscKitCookies()],
  })
  /** What the server sends before anything the request decides: the page the build can store. */
  const shell = async (page: ReactNode) => {
    const stream = await renderToReadableStream(page, { onError: () => {} })
    const { value } = await stream.getReader().read()

    return new TextDecoder().decode(value)
  }
  const panelWith = (path: string, more = {}) =>
    definePanel({
      signInLimit: false,
      theme: { ...shadcn, Bare: ({ children }) => <main data-frame>{children}</main> },
      path,
      resources: [],
      auth,
      register: true,
      resetPassword: true,
      tenancy: {
        tenants: () => [],
        current: () => null,
        switch: () => {},
        register: {
          path: `/new-in${path}`,
          form: z.object({ name: z.string() }),
          create: () => ({ id: 'a', name: 'A' }),
        },
      },
      ...more,
    })

  test('each page is its frame, heading and form, not a skeleton', async () => {
    const panel = panelWith('/at-once')

    for (const [Page, title, field] of [
      [panel.Login, english.signInTitle, 'email'],
      [panel.Register, english.register, 'confirm'],
      [panel.ResetPassword, english.forgotPasswordTitle, 'email'],
      [panel.RegisterTenant, english.newTenant, 'name'],
    ] as const) {
      const drawn = await shell(<Page />)

      expect(drawn).toContain('<main data-frame="true">')
      expect(drawn).toContain(title)
      expect(inputNamed(drawn, field)).not.toBe('')
      // It takes nothing typed: the form that replaces it would not have it.
      expect(drawn).toMatch(/<div inert="" aria-busy="true"/)
      expect(drawn).not.toContain('data-slot="skeleton"')
    }
  })

  test('words the app is asked for are waited for', async () => {
    const { Login } = panelWith('/asked-words', { messages: () => ({ signInTitle: 'Anmelden' }) })

    expect(await shell(<Login />)).toContain('data-slot="skeleton"')
  })
})

describe('the login page', () => {
  test('is one card: its heading, the buttons, then the form, the one used last marked', async () => {
    const drawn = (lastUsed?: string) =>
      html(
        <SignInPage title="Welcome back" description="Sign in to your account" messages={english}>
          <SignIn
            to={null}
            password={{ action }}
            passkey={{} as never}
            providers={[{ id: 'google', label: 'Continue with Google', action, icon: null }]}
            {...(lastUsed ? { lastUsed } : {})}
            messages={english}
          />
        </SignInPage>,
      )
    const page = await drawn('google')
    const order = [
      'Welcome back',
      english.signInWithPasskey,
      'Continue with Google',
      english.lastUsed,
      english.orContinueWith,
      'name="email"',
      'name="password"',
    ].map((part) => page.indexOf(part))

    expect(page.match(/data-slot="card"/g)).toHaveLength(1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order).not.toContain(-1)
    expect(page.split(english.lastUsed)).toHaveLength(2)
    expect((await drawn('password')).indexOf(english.lastUsed)).toBeGreaterThan(order.at(-1)!)
    // One this page does not offer, or a first visit, marks nothing.
    expect(await drawn('github')).not.toContain(english.lastUsed)
    expect(await drawn()).not.toContain(english.lastUsed)
  })

  test("says the provider's error over the form", async () => {
    const page = await html(
      <SignIn to={null} error={english.oauthNotLinked} password={{ action }} messages={english} />,
    )

    expect(page).toContain(
      `<p role="alert" class="text-sm text-destructive">${english.oauthNotLinked.replace("'", '&#x27;')}</p>`,
    )
  })

  test('sign up posts the to it was handed', async () => {
    expect(
      inputNamed(await html(<SignUp to="/desk" action={action} login="/login" messages={english} />), 'to'),
    ).toContain('value="/desk"')
  })
})

describe('Bare', () => {
  test("BareProviders is Bare without Bare's layout, so an app's frame does not sit inside it", async () => {
    const own = await html(
      <BareProviders modeToggle={false} messages={english}>
        <div className="two-columns">form</div>
      </BareProviders>,
    )
    const shadcn = await html(
      <Bare modeToggle={false} messages={english}>
        form
      </Bare>,
    )

    expect(own).toContain('<div class="two-columns">form</div>')
    expect(own).not.toContain('<main')
    expect(shadcn).toContain('<main class="mx-auto flex min-h-svh')
  })
})

describe('the profile page', () => {
  const draw = (more: { email?: boolean; password?: typeof action } = {}) =>
    html(
      <Profile
        user={{ name: 'Ada', email: 'ada@press.test' }}
        save={action}
        email={more.email ?? false}
        {...(more.password ? { password: more.password } : {})}
        messages={english}
      />,
    )

  test('shows an email that cannot be changed, and no password form for a visitor with none', async () => {
    const page = await draw()

    expect(inputNamed(page, 'name')).toContain('value="Ada"')
    expect(inputNamed(page, 'email').toLowerCase()).toContain('readonly')
    expect(page).toContain(english.emailNotYours)
    expect(page).not.toContain(english.changePassword)
  })

  test('offers to sign out the other devices, and never this one', async () => {
    const here = { id: 'a', name: 'Chrome on Mac', current: true, lastUsed: 'Dec 26, 2026' }
    const phone = { id: 'b', name: 'Safari on iPhone', current: false, lastUsed: null }
    const listed = (list: (typeof here | typeof phone)[]) =>
      html(
        <Profile
          user={{ name: 'Ada' }}
          save={action}
          email={false}
          devices={{ list, signOut: async () => null, signOutOthers: async () => null }}
          messages={english}
        />,
      )
    const both = await listed([here, phone])

    expect(both).toContain(english.thisDevice)
    expect(both).toContain('Last used Dec 26, 2026')
    expect(both).toContain('aria-label="Sign out Safari on iPhone"')
    expect(both).not.toContain('aria-label="Sign out Chrome on Mac"')
    expect(both).toContain(english.signOutOthers)
    expect(await listed([here])).not.toContain(english.signOutOthers)
  })

  test('takes a new email and a new password where it may', async () => {
    const page = await draw({ email: true, password: action })

    expect(inputNamed(page, 'email').toLowerCase()).not.toContain('readonly')

    for (const [name, complete] of [
      ['password', 'current-password'],
      ['newPassword', 'new-password'],
      ['confirm', 'new-password'],
    ]) {
      expect(inputNamed(page, name!)).toContain('type="password"')
      expect(inputNamed(page, name!).toLowerCase()).toContain(`autocomplete="${complete}"`)
    }
  })
})

test('a number is a plain number input until JavaScript runs, so the form posts it without', async () => {
  const page = await html(
    <NumberInput
      name="price"
      defaultValue="10.5"
      min={0}
      locale="de"
      increaseLabel="Mehr"
      decreaseLabel="Weniger"
      required
    />,
  )

  expect(page.match(/<input/g)).toHaveLength(1)
  expect(inputNamed(page, 'price')).toContain('type="number"')
  expect(inputNamed(page, 'price')).toContain('step="any"')
  expect(inputNamed(page, 'price')).toContain('value="10.5"')
})
