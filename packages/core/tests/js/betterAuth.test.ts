/**
 * Better Auth's cookies, on rsc-kit's response.
 *
 * A sign-in through auth.api returns data, not a response, and its session
 * cookie was lost unless the action asked for the headers and passed them on.
 */

import { describe, expect, test } from 'bun:test'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { rscKitCookies } from '../../src/betterAuth'
import { withResponseDraft } from '../../src/request'

const auth = betterAuth({
  baseURL: 'http://localhost:3000',
  secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  emailAndPassword: { enabled: true },
  logger: { disabled: true },
  plugins: [rscKitCookies()],
})

const headersFrom = (cookie?: string) => new Headers(cookie ? { cookie } : {})

describe('a sign-in from an action', () => {
  test('puts the session cookie on the response, with nothing passed by hand', async () => {
    const set = await withResponseDraft(async ({ taken }) => {
      await auth.api.signUpEmail({
        body: { email: 'merchant@ventorva.test', password: 'correct-horse-battery', name: 'Ada' },
        headers: headersFrom(),
      })

      return taken().getSetCookie()
    })

    expect(set.some((cookie) => cookie.startsWith('better-auth.session_token='))).toBe(true)
  })
})

describe('later in the same request', () => {
  test('a session read finds the sign-in that just happened', async () => {
    const email = await withResponseDraft(async () => {
      await auth.api.signInEmail({
        body: { email: 'merchant@ventorva.test', password: 'correct-horse-battery' },
        headers: headersFrom(),
      })

      // The headers that arrived, with no session in them.
      return (await auth.api.getSession({ headers: headersFrom() }))?.user.email
    })

    expect(email).toBe('merchant@ventorva.test')
  })

  test('nothing written, nothing changed: a visitor with no cookie has no session', async () => {
    const session = await withResponseDraft(async () => auth.api.getSession({ headers: headersFrom() }))

    expect(session).toBeNull()
  })
})

describe('after the response went out', () => {
  test('nothing is set, and nothing is warned about', async () => {
    const warned: unknown[] = []
    const warn = console.warn
    console.warn = (...args: unknown[]) => void warned.push(args)

    try {
      const set = await withResponseDraft(async ({ taken, seal }) => {
        seal()
        await auth.api.signInEmail({
          body: { email: 'merchant@ventorva.test', password: 'correct-horse-battery' },
          headers: headersFrom(),
        })

        return taken().getSetCookie()
      })

      expect(set).toEqual([])
      expect(warned).toEqual([])
    } finally {
      console.warn = warn
    }
  })
})

describe('outside a request', () => {
  test('a call still works, and sets nothing', async () => {
    const answer = await auth.api.signInEmail({
      body: { email: 'merchant@ventorva.test', password: 'correct-horse-battery' },
      headers: headersFrom(),
    })

    expect(answer.user.email).toBe('merchant@ventorva.test')
  })
})
