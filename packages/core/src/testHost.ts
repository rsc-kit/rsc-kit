// A backend for tests: answers rpc() calls and host middleware the way a Go
// or Laravel host answers them over HTTP, without one running.
//
// The app under test talks to it through the real client, httpHostCalls,
// handed a fetch that answers in-process. So a test exercises what ships -
// batching, a redirect raised as the engine's own, an unauthenticated reply
// becoming a 401 - and only the backend is stood in for.

import type { HostCallReply } from './hostCalls.js'
import { CHANGED_FUNCTION, memoryVersions } from './changed.js'
import type { ChangedAnswer, ChangedQuery } from './changed.js'

const REPLY = Symbol.for('rsc-kit.test-host-reply')
/** Cookies a reply sets: sent as Set-Cookie headers, never in the body. */
const COOKIES = Symbol.for('rsc-kit.test-host-cookies')

/** The name the engine asks a host's route guards under. */
export const HOST_MIDDLEWARE = '__rsc.middleware'

/**
 * Tag versions for a test host, kept in the test.
 *
 *     const names = testChanges()
 *     const app = await createTestApp({ host: { ...names.host, 'Repos.list': () => repos } })
 *     names.changed('team:1:repos')          // what the backend's webhook would say
 *
 * `host` answers `__rsc.changed` the way an adapter does - holding the call up
 * to `wait` for a name to move - and `changed` moves one.
 */
/**
 * The test host's answer to `__rsc.changed`: given what any test host is
 * given, answering a `ChangedAnswer`.
 *
 * Both halves matter. It takes `HostCallInput`, so an untyped host of
 * `HostHandler`s accepts it; it returns a `ChangedAnswer`, so a host typed
 * from the app's rsc-host.json - whose `__rsc.changed` must answer one -
 * accepts it too. Typed as `HostHandler`, it returned `unknown`, and
 * spreading it into a typed host did not compile.
 */
export interface ChangedHost {
  [CHANGED_FUNCTION]: (call: HostCallInput) => Promise<ChangedAnswer>
}

export function testChanges(): { host: ChangedHost; changed: (...names: string[]) => void } {
  const source = memoryVersions()

  return {
    host: {
      [CHANGED_FUNCTION]: async ({ args }) => {
        const query = args[0] as Partial<ChangedQuery> | undefined

        return { versions: await source.changed(query?.since ?? {}, Math.min(query?.wait ?? 0, 5_000)) }
      },
    },
    changed: (...names) => void source.bump(names),
  }
}

/** What a test handler is given: the call's arguments, and the headers the renderer forwarded. */
export interface HostCallInput {
  args: unknown[]
  /** The visitor's request headers the renderer passed on - the cookie, the Accept-Language. */
  headers: Headers
  /**
   * Asked by `createTestApp().anonymous()`: answer as the action's guards
   * would, with no arguments, and do nothing else. A handler that checks
   * first and acts after can return before acting when this is set.
   */
  probe?: boolean
}

/** Answers one function. Return a value for its result, or one of `hostReply`'s answers. */
export type HostHandler = (call: HostCallInput) => unknown

type Reply = Omit<HostCallReply, 'result'> & { [REPLY]: true }

/** One of the protocol's own answers, from `hostReply`. */
export type HostReply = Reply

declare global {
  /**
   * The backend's functions, as the build read them from rsc-host.json:
   * each one's arguments and result. Written into .rsc-kit/rsc-env.d.ts;
   * empty without a manifest.
   */
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface RscHostFunctions {}
}

type Answer<T> = T | HostReply | Promise<T | HostReply>

type Guards = {
  [HOST_MIDDLEWARE]?: (call: {
    args: [names: string[], page?: { url: string | null; params: Record<string, string> }]
    headers: Headers
  }) => Answer<true>
  [CHANGED_FUNCTION]?: (call: { args: [query: ChangedQuery]; headers: Headers }) => Answer<ChangedAnswer>
}

/**
 * The backend's functions, by the name rpc() calls them with.
 *
 * Typed from the app's rsc-host.json when it has one: a handler may only
 * answer for a function the backend has, is given its arguments, and returns
 * its result or one of `hostReply`'s answers - never a shape the backend
 * would not send, which is how a fake drifts from the real thing while its
 * tests stay green. Without a manifest, any name and any value.
 *
 * Route guards declared for the host are asked as `__rsc.middleware`
 * (`HOST_MIDDLEWARE`), with the guard names as the first argument; answer
 * `true` to let the page render.
 */
export type TestHost = [keyof RscHostFunctions] extends [never]
  ? Record<string, HostHandler>
  : {
      [K in keyof RscHostFunctions]?: RscHostFunctions[K] extends { args: infer A extends unknown[]; result: infer R }
        ? (call: { args: A; headers: Headers }) => Answer<R>
        : never
    } & Guards

const reply = (fields: Omit<Reply, typeof REPLY>): Reply => ({ ...fields, [REPLY]: true })

/**
 * The protocol's own answers, for a handler to return.
 *
 *     host: {
 *       'Apps.list': ({ headers }) =>
 *         headers.get('cookie')?.includes('session=') ? [{ id: 1 }] : hostReply.unauthenticated(),
 *       'Apps.create': ({ args }) => hostReply.invalid({ name: ['Taken.'] }),
 *     }
 */
export const hostReply = {
  /** No session: the page answers 401, an action its auth error. */
  unauthenticated: (message?: string): Reply => reply({ unauthenticated: true, error: message }),
  /** A session that still may not: 403. */
  unauthorized: (message?: string): Reply => reply({ unauthorized: true, error: message }),
  /** Send the visitor somewhere else, as the host's redirect does. */
  redirect: (to: string, status = 307): Reply => reply({ redirect: to, redirectStatus: status }),
  /**
   * Refuse with a status - a 404 for a record this caller cannot see, a 429 -
   * and, optionally, data for the page to act on: what is blocking a delete.
   * With data it reaches an action as `refuse()` does, as `result.refusal`.
   */
  refuse: (status: number, message = 'Refused.', data?: unknown): Reply =>
    reply(
      data === undefined
        ? { error: message, refusalStatus: status }
        : { error: message, refusalStatus: status, refusalData: data },
    ),
  /** The input was refused, by field: an action returns these as validationErrors. */
  invalid: (errors: Record<string, string[]>): Reply => reply({ validationErrors: errors }),
  /** An unexpected failure, as an adapter answers a crash: an error, not a refusal. */
  fail: (message = 'Something went wrong.'): Reply => reply({ error: message }),
  /** A result, and the regions of the page the call says it changed. */
  revalidating: (result: unknown, ...targets: string[]): Reply =>
    reply({ result, revalidate: targets } as Omit<Reply, typeof REPLY>),
  /** A result, and cookies set on the response - a login's session: `'session=abc; Path=/; HttpOnly'`. */
  settingCookies: (result: unknown, ...cookies: string[]): Reply =>
    reply({ result, [COOKIES]: cookies } as unknown as Omit<Reply, typeof REPLY>),
} as const

function isReply(value: unknown): value is Reply {
  return typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[REPLY] === true
}

async function answer(
  host: TestHost,
  name: string,
  args: unknown[],
  headers: Headers,
  probe = false,
): Promise<HostCallReply> {
  // By a name only known at runtime: a typed host has no index signature.
  const handler = (host as Record<string, HostHandler | undefined>)[name]

  // Fails the call rather than answering null: a function the test forgot
  // is a test that would otherwise pass against nothing.
  if (!handler) {
    return {
      error:
        name === HOST_MIDDLEWARE
          ? `the page asked its host guards (${JSON.stringify(args[0])}) and the test host has no "${HOST_MIDDLEWARE}" handler`
          : `the test host has no handler for ${JSON.stringify(name)}`,
    }
  }

  const value = await handler(probe ? { args, headers, probe } : { args, headers })

  if (isReply(value)) {
    // Symbol keys survive the rest spread; COOKIES is read off by the fetch
    // below, and JSON leaves it out of the body.
    const { [REPLY]: _, ...fields } = value

    return fields
  }

  return { result: value === undefined ? null : value }
}

/**
 * A fetch that answers the host-call endpoint from `host`: one call as
 * itself, a batch as `{ replies }`, in order.
 */
export function testHostFetch(host: TestHost): typeof fetch {
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    const body = JSON.parse(String(init?.body ?? '{}')) as
      { function: string; args?: unknown[]; probe?: boolean } | { calls: { function: string; args?: unknown[] }[] }

    // The renderer's own headers are not the visitor's.
    headers.delete('x-rsc-host-secret')
    headers.delete('content-type')

    const json = (value: unknown) =>
      new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

    if ('calls' in body) {
      return json({
        replies: await Promise.all(body.calls.map((c) => answer(host, c.function, c.args ?? [], headers))),
      })
    }

    // A probe is answered as the guards would: a refusal as itself, with its
    // status, and anything else as having got past them.
    if (body.probe) {
      const probed = await answer(host, body.function, [], headers, true)

      if (probed.unauthenticated) return new Response(JSON.stringify(probed), { status: 401 })
      if (probed.unauthorized) return new Response(JSON.stringify(probed), { status: 403 })
      if (probed.redirect) return json(probed)
      if (probed.error !== undefined)
        return new Response(JSON.stringify(probed), { status: probed.refusalStatus ?? 500 })

      return json({ probe: 'passed' })
    }

    const single = await answer(host, body.function, body.args ?? [], headers)
    const cookies = (single as { [COOKIES]?: string[] })[COOKIES] ?? []
    const response = json(single)

    for (const cookie of cookies) response.headers.append('Set-Cookie', cookie)

    return response
  }) as typeof fetch
}
