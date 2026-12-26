/**
 * Rate limits: how often one visitor, account or email may do a thing.
 *
 *     const messages = limiter({ name: 'contact', max: 5, windowMs: 60_000 })
 *
 *     export const send = open.use(rateLimited(messages)).input(message).handler(…)
 *
 * The counting is a store's. The one here is this process's memory; an app
 * with several servers gives one they share - Redis, a table of its own. The
 * package ships no database store, since the table and the client are the app's.
 */

import { type ActionMiddleware, refuse } from './action.js'
import { COUNTS_ONLY } from './actionLimit.js'
import { checkingOnly, requestClientIp } from './request.js'

/**
 * Where attempts are counted: a counter per key that empties when its window
 * ends. `increment` must count in one step - read then write, and two requests
 * at the same moment both get through.
 */
export interface LimitStore {
  /** Count one more. The first of a window starts it. */
  increment(key: string, windowMs: number): Promise<{ count: number; resetAt: Date }>
  /** Forget the key. */
  reset(key: string): Promise<void>
}

export interface LimiterOptions {
  /** What is limited. Part of every key, so limiters sharing a store count apart: each needs its own. */
  name: string
  /** How many attempts a window lets through. */
  max: number
  /** How long a window lasts, from its first attempt. */
  windowMs: number
  /** Where to count. This process's memory by default, one for each limiter. */
  store?: LimitStore
}

export interface LimitAttempt {
  allowed: boolean
  /** Seconds until the window ends; 0 when allowed. */
  retryAfter: number
}

export interface Limiter {
  /** Count one attempt, and say whether it may go ahead. */
  attempt(key: string): Promise<LimitAttempt>
  /** Forget the key: a sign-in that succeeded. */
  reset(key: string): Promise<void>
}

/** Counts in this process's memory, holding at most `most` keys. */
export function memoryStore(most = 10_000): LimitStore {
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

export function limiter({ name, max, windowMs, store = memoryStore() }: LimiterOptions): Limiter {
  // NaN from a missing setting would compare false for ever: no limit at all,
  // or nobody let through, and nothing saying which.
  if (!(max >= 1) || !(windowMs > 0)) {
    throw new Error(`[rsc-kit] The limiter "${name}" needs a max of at least 1 and a windowMs above 0.`)
  }

  const named = (key: string) => `${name}:${key}`

  return {
    async attempt(key) {
      const { count, resetAt } = await store.increment(named(key), windowMs)

      return count <= max
        ? { allowed: true, retryAfter: 0 }
        : { allowed: false, retryAfter: Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)) }
    },
    reset: (key) => store.reset(named(key)),
  }
}

/**
 * What to count a visitor by. An IPv6 connection is usually given a whole /64,
 * so its addresses are counted together: one visitor cannot switch to a new
 * address for every attempt.
 */
export function visitorKey(ip: string | null = requestClientIp()): string {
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

export interface RateLimitedOptions {
  /** What the person refused is told, given the seconds to wait. */
  message?: (retryAfter: number) => string
}

function wait(seconds: number): string {
  const [count, unit] =
    seconds < 120
      ? [seconds, 'second']
      : seconds < 7200
        ? [Math.ceil(seconds / 60), 'minute']
        : [Math.ceil(seconds / 3600), 'hour']

  return `Too many attempts. Try again in ${count} ${unit}${count === 1 ? '' : 's'}.`
}

/**
 * A limit as an action client's step: `.use(rateLimited(limit))`. Counts by the
 * visitor's address, or by what `key` answers. One over is refused with a 429
 * and its Retry-After before the handler runs.
 *
 * It says how often and not who, so it does not make an action guarded: the
 * client still needs a check of its own, or `.public()`.
 */
export function rateLimited<Ctx = Record<never, never>, Input = unknown, Args = unknown>(
  limit: Pick<Limiter, 'attempt'>,
  key: (call: { ctx: Ctx; input: Input | undefined; args: Args | undefined }) => string | Promise<string> = () =>
    visitorKey(),
  { message = wait }: RateLimitedOptions = {},
): ActionMiddleware<Ctx, Record<string, never>, Input, Args> {
  const step: ActionMiddleware<Ctx, Record<string, never>, Input, Args> = async ({ ctx, input, args, next }) => {
    // A form checking a field as it is left is not an attempt.
    if (checkingOnly()) return next()

    const { allowed, retryAfter } = await limit.attempt(await key({ ctx, input, args }))

    if (!allowed) refuse(message(retryAfter), undefined, { status: 429, retryAfter })

    return next()
  }

  return Object.defineProperty(step, COUNTS_ONLY, { value: true })
}
