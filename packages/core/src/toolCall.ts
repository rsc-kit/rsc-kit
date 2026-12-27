// Who an AI app's call is for, and how it reaches the app's own routes.
//
// Beside mcp.ts and not in it: the engine opens this for a route, and an app
// that offers no tools should not load what describes them.

import { resolveScope } from './revalidate.js'
import { headers } from './request.js'
import type { Dispatch } from './mcp.js'

/** What is ambient while a route.ts answers, and inside a tool it calls. */
interface Call {
  dispatch?: Dispatch
  caller?: unknown
}

interface Scope {
  getStore(): Call | undefined
  run<T>(store: Call, fn: () => T): T
}

const SCOPE = Symbol.for('@rsc-kit/core.tool-call')
const globals = globalThis as Record<symbol, unknown>

let ready: Promise<void> | null = null

async function scope(): Promise<Scope> {
  if (!globals[SCOPE]) {
    // Shared by every copy of this module, as the request's scope is.
    ready ??= resolveScope().then((resolved) => {
      globals[SCOPE] ??= resolved
    })

    await ready
  }

  return globals[SCOPE] as Scope
}

/** Run something as a call: a route.ts the engine answers with, or a tool. What is not said stays as it was. */
export async function asCall<T>(call: Call, run: () => T): Promise<Awaited<T>> {
  const own = await scope()

  return await own.run({ ...own.getStore(), ...call }, run)
}

export function currentCall(): Call | undefined {
  return (globals[SCOPE] as Scope | undefined)?.getStore()
}

/**
 * Who an AI app is calling for, inside a tool: the `caller` your /mcp route
 * gave `answerTools()`. Null for every other request, and for tools anyone
 * may use.
 *
 *     const caller = await toolCaller<{ userId: string }>()
 *
 * Read it where the app works out who is signed in, and every guard that
 * asks there answers for a tool as well as a page.
 */
export async function toolCaller<T = unknown>(): Promise<T | null> {
  // The visitor, as a cookie is: an answer that read it is not stored for
  // everyone.
  await headers()

  return (currentCall()?.caller as T | undefined) ?? null
}
