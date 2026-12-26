/**
 * Rate limits: how often one visitor, account or email may do a thing.
 *
 *     const messages = limiter({ name: 'contact', max: 5, windowMs: 60_000, store })
 *
 *     export const send = open.use(rateLimited(messages)).input(message).handler(…)
 *
 * The counting is a store's, and the app always says which: memoryStore() for
 * one server, or one several servers share - Redis, a table of its own. There
 * is no default, since counting in memory where it does not hold looks exactly
 * like a limit that works. The package ships no database store: the table and
 * the client are the app's.
 */

import { type ActionMiddleware, refuse } from './action.js'
import { COUNTS_ONLY } from './actionLimit.js'
import { checkingOnly, connection, requestClientIp } from './request.js'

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
  /** Where to count: memoryStore() for one server, or a store several share. */
  store: LimitStore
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

/**
 * Counts in this process's memory, holding at most `most` keys: right for one
 * server that stays up. Several each count alone, and so does every isolate of
 * a Cloudflare Worker, where the first count says so in the log.
 */
export function memoryStore(most = 10_000): LimitStore {
  const counts = new Map<string, { count: number; resetAt: number }>()
  let warned = false

  return {
    async increment(key, windowMs) {
      if (!warned && globalThis.navigator?.userAgent === 'Cloudflare-Workers') {
        warned = true
        console.warn(
          '[rsc-kit] A rate limit is counted in memoryStore(), and a Worker runs in many isolates, each with a memory of its own: it limits next to nothing. Give the limiter a store they share, such as D1. See https://docs.rsc-kit.dev/guides/rate-limiting#on-cloudflare-workers',
        )
      }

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

export function limiter({ name, max, windowMs, store }: LimiterOptions): Limiter {
  // NaN from a missing setting would compare false for ever: no limit at all,
  // or nobody let through, and nothing saying which.
  if (!(max >= 1) || !(windowMs > 0)) {
    throw new Error(`[rsc-kit] The limiter "${name}" needs a max of at least 1 and a windowMs above 0.`)
  }
  if (typeof store?.increment !== 'function') {
    throw new Error(
      `[rsc-kit] The limiter "${name}" needs a store: memoryStore() for one server, or one several servers share.`,
    )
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

/** One method's limit, when a visitor's address is not what to count or the message is not the one to send. */
export interface RouteLimit extends RateLimitedOptions {
  limit: Pick<Limiter, 'attempt'>
  /** What to count by. Default `visitorKey()`, the visitor's address. */
  key?: (request: Request) => string | Promise<string>
}

/**
 * What a route.ts exports to limit its methods:
 *
 *     export const rateLimit = { POST: subscribes } satisfies RouteRateLimit
 *
 * One over is answered 429 with its Retry-After, after the middleware.ts
 * above the route and before the body is read. A HEAD answered by GET counts
 * as one.
 */
export type RouteRateLimit = Partial<
  Record<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS', Pick<Limiter, 'attempt'> | RouteLimit>
>

/**
 * Throws for a route's `rateLimit` that would limit nothing: a method the
 * file does not answer, or a value that cannot count. @internal
 */
export function checkRouteLimit(name: string, module: Record<string, unknown>): void {
  const declared = module.rateLimit

  if (declared === undefined) return

  if (declared === null || typeof declared !== 'object' || 'attempt' in declared) {
    throw new Error(`[rsc-kit] ${name}: export const rateLimit is an object keyed by method - { POST: limiter }.`)
  }

  for (const [method, one] of Object.entries(declared as Record<string, Partial<RouteLimit & Limiter> | null>)) {
    if (typeof module[method] !== 'function') {
      throw new Error(`[rsc-kit] ${name}: export const rateLimit names ${method}, which the file does not answer.`)
    }

    if (typeof one?.attempt !== 'function' && typeof one?.limit?.attempt !== 'function') {
      throw new Error(`[rsc-kit] ${name}: the rateLimit of ${method} is not a limiter(), nor { limit: limiter() }.`)
    }
  }
}

/** Count a request against its route's `rateLimit`, and refuse one over it. @internal */
export async function limitRoute(name: string, module: Record<string, unknown>, request: Request): Promise<void> {
  if (module.rateLimit === undefined) return

  checkRouteLimit(name, module)

  const declared = module.rateLimit as RouteRateLimit
  const method = request.method === 'HEAD' && module.HEAD === undefined ? 'GET' : request.method
  const own = declared[method as keyof RouteRateLimit]

  if (!own) return

  // Not at the build: a stored answer is one nobody counts, and the count
  // would be the build machine's.
  await connection()

  const { limit, key = () => visitorKey(), message = wait }: RouteLimit = 'attempt' in own ? { limit: own } : own
  const { allowed, retryAfter } = await limit.attempt(await key(request))

  if (!allowed) refuse(message(retryAfter), undefined, { status: 429, retryAfter })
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
