// The sign-in pages as shadcn draws them: every password is Base UI's
// Password Field, and every checkbox Base UI's - each still a real input
// under the name the actions read, so a form posts before JavaScript runs.

import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import { english } from '../src/admin/messages'
import { SignIn, SignUp, TwoFactorChallenge } from '../src/shadcn/auth'
import { Bare, BareProviders } from '../src/shadcn/pages'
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

describe('the login page', () => {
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
