// Someone an admin banned with Better Auth's admin plugin: told so once they
// have proved who they are, and nothing before that.
import { expect, test } from 'bun:test'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { admin } from 'better-auth/plugins'
import { rscKitCookies } from '@rsc-kit/core/better-auth'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import { theme as bare } from './theme'

const theme = { ...bare, SignIn: () => null, TwoFactorChallenge: () => null }

test('a banned user is told their account is suspended, and a stranger guessing is not', async () => {
  const auth = betterAuth({
    baseURL: 'http://panel.test',
    secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
    disabledPaths: ['/sign-in/email'],
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true, disableSignUp: true },
    logger: { disabled: true },
    plugins: [admin(), rscKitCookies()],
  })
  const panel = definePanel({ theme, path: '/banned', resources: [], auth, signInLimit: false })
  const email = 'ada@press.test'
  const attempt = (password: string) =>
    withResponseDraft(() =>
      withRequest(new Request('http://panel.test/banned/login', { method: 'POST' }), () =>
        withCache(() => panel.act.signIn.password({ email, password })),
      ),
    )

  const { user } = await auth.api.createUser({ body: { email, password: 'correct-horse-battery', name: 'Ada' } })

  expect(await attempt('correct-horse-battery')).toEqual({ redirected: '/banned' })

  await (await auth.$context).internalAdapter.updateUser(user.id, { banned: true })

  expect(await attempt('correct-horse-battery')).toEqual({
    validationErrors: { email: ['This account has been suspended.'] },
  })
  expect(await attempt('a-wrong-guess')).toEqual({
    validationErrors: { email: ['These credentials do not match our records.'] },
  })
})
