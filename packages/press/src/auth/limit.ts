// The limits a panel's sign-in counts when the app turns them on with
// `signInLimit: true`: Better Auth's own limiter guards its HTTP endpoints,
// which press's actions do not go through.

import type { Attempt, SignInLimit } from './contract.js'

/**
 * Where attempts are counted: a counter per key that empties when its window
 * ends. In this process's memory unless the app gives one - a table, Redis -
 * so that several servers count together.
 */
export interface AttemptStore {
  /** Count one more. The first of a window starts it. */
  increment(key: string, windowMs: number): Promise<{ count: number; resetAt: Date }>
  /** Forget the key. */
  reset(key: string): Promise<void>
}

/** Counts in this process's memory, holding at most `most` keys. */
function memory(most = 10_000): AttemptStore {
  const counts = new Map<string, { count: number; resetAt: number }>()

  return {
    async increment(key, windowMs) {
      const now = Date.now()
      const held = counts.get(key)

      if (held && held.resetAt > now) return { count: ++held.count, resetAt: new Date(held.resetAt) }

      counts.delete(key)

      // Full: forget the window started first. Never refuse the new key
      // instead, or a flood of made-up emails locks every real visitor out.
      if (counts.size >= most) counts.delete(counts.keys().next().value!)

      counts.set(key, { count: 1, resetAt: now + windowMs })

      return { count: 1, resetAt: new Date(now + windowMs) }
    },
    async reset(key) {
      counts.delete(key)
    },
  }
}

/**
 * What to count a visitor by. An IPv6 connection is usually given a whole /64,
 * so its addresses are counted together: one visitor cannot switch to a new
 * address for every attempt.
 */
export function visitorKey(ip: string | null): string {
  if (!ip) return 'unknown'
  if (!ip.includes(':')) return ip

  const address = ip.split('%')[0]!.toLowerCase()
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address)

  if (mapped) return mapped[1]!

  const [head, tail] = address.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups =
    tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right]

  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`
}

const MINUTE = 60_000

/**
 * Press's limits. Guesses at one account's password are counted from one place
 * and from anywhere, since guesses spread over many addresses never reach the
 * first; both are cleared by signing in, so signing in and out is never what
 * locks someone out. The rest are counted by visitor.
 */
export function builtInLimit(shared?: AttemptStore): SignInLimit {
  const limiter = (name: string, most: number, windowMs: number) => {
    // A store of its own each: a flood in one never pushes out another's counts.
    const store = shared ?? memory()
    const named = (key: string) => `press:${name}:${key}`

    return {
      /** How long this one must wait, in seconds, or 0. */
      async attempt(key: string): Promise<number> {
        const { count, resetAt } = await store.increment(named(key), windowMs)

        return count <= most ? 0 : Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000))
      },
      reset: (key: string) => store.reset(named(key)),
    }
  }

  const guessesHere = limiter('guesses-here', 5, MINUTE)
  const guessesAnywhere = limiter('guesses-anywhere', 20, 15 * MINUTE)
  const mailAMinute = limiter('mail-minute', 3, MINUTE)
  const mailADay = limiter('mail-day', 10, 24 * 60 * MINUTE)
  const others = limiter('others', 10, MINUTE)

  const here = ({ email, ip }: Attempt) => `${email ?? ''}|${visitorKey(ip)}`

  return {
    async attempt(attempt) {
      const visitor = visitorKey(attempt.ip)
      const each = `${attempt.kind}|${visitor}`

      return Math.max(
        ...(await Promise.all(
          attempt.kind === 'sign-in'
            ? [guessesHere.attempt(here(attempt)), guessesAnywhere.attempt(attempt.email ?? visitor)]
            : attempt.kind === 'register' || attempt.kind === 'reset-password'
              ? [mailAMinute.attempt(each), mailADay.attempt(each)]
              : [others.attempt(each)],
        )),
      )
    },
    async succeeded(attempt) {
      if (attempt.kind !== 'sign-in' || !attempt.email) return

      await Promise.all([guessesHere.reset(here(attempt)), guessesAnywhere.reset(attempt.email)])
    },
  }
}
