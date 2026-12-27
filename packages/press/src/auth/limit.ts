// The limits a panel's sign-in counts when the app gives `signInLimit` a store
// and no attempt() of its own: Better Auth's own limiter guards its HTTP endpoints,
// which press's actions do not go through.

import { limiter, type LimitStore, visitorKey } from '@rsc-kit/core/rate-limit'
import type { Attempt, SignInLimit } from './contract.js'

const MINUTE = 60_000

/**
 * Press's limits. Guesses at one account's password are counted from one place
 * and from anywhere, since guesses spread over many addresses never reach the
 * first; both are cleared by signing in, so signing in and out is never what
 * locks someone out. The rest are counted by visitor.
 */
export function builtInLimit(store: LimitStore): SignInLimit {
  const limit = (name: string, max: number, windowMs: number) =>
    limiter({ name: `press:${name}`, max, windowMs, store })

  const guessesHere = limit('guesses-here', 5, MINUTE)
  const guessesAnywhere = limit('guesses-anywhere', 20, 15 * MINUTE)
  const mailAMinute = limit('mail-minute', 3, MINUTE)
  const mailADay = limit('mail-day', 10, 24 * 60 * MINUTE)
  // A team is invited in one sitting, so by the visitor there are more of
  // these; one address is mailed only so often, whoever asks.
  const invites = limit('invites', 50, 60 * MINUTE)
  const invitesTo = limit('invites-to', 3, 60 * MINUTE)
  const others = limit('others', 10, MINUTE)

  const here = ({ email, ip }: Attempt) => `${email ?? ''}|${visitorKey(ip)}`

  return {
    async attempt(attempt) {
      const visitor = visitorKey(attempt.ip)
      const each = `${attempt.kind}|${visitor}`

      const asked = await Promise.all(
        attempt.kind === 'sign-in'
          ? [guessesHere.attempt(here(attempt)), guessesAnywhere.attempt(attempt.email ?? visitor)]
          : attempt.kind === 'register' || attempt.kind === 'reset-password'
            ? [mailAMinute.attempt(each), mailADay.attempt(each)]
            : attempt.kind === 'invite'
              ? [invites.attempt(each), invitesTo.attempt(attempt.email ?? visitor)]
              : [others.attempt(each)],
      )

      return Math.max(...asked.map(({ retryAfter }) => retryAfter))
    },
    async succeeded(attempt) {
      if (attempt.kind !== 'sign-in' || !attempt.email) return

      await Promise.all([guessesHere.reset(here(attempt)), guessesAnywhere.reset(attempt.email)])
    },
  }
}
