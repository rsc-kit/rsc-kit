// The sign-in pages as shadcn draws them: every password is Base UI's
// Password Field, and every checkbox Base UI's - each still a real input
// under the name the actions read, so a form posts before JavaScript runs.

import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import { english } from '../src/admin/messages'
import { SignIn, SignUp, TwoFactorChallenge } from '../src/shadcn/auth'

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
    const page = await html(<SignUp action={action} login="/login" messages={english} />)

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
