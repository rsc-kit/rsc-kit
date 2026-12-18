/**
 * A built server stopped by a rollout. srvx drains in-flight requests on
 * SIGTERM and Nitro then calls its `close` hooks, but neither exits, and an
 * app holding a pool open waited for its SIGKILL. The shutdown plugin calls
 * the app's shutdown() on `close` and exits - or, where nothing closes the
 * server on a signal, once the drain window has passed.
 */

import { describe, expect, test } from 'bun:test'
import { SHUTDOWN_PLUGIN } from '../../src/vite'

function plugin(env: Record<string, string> = {}) {
  const listeners: Record<string, () => void> = {}
  const closeHooks: (() => unknown)[] = []
  const events: string[] = []
  const fakeProcess = {
    env,
    once: (signal: string, fn: () => void) => void (listeners[signal] = fn),
    exit: (code: number) => void events.push('exit ' + code),
  }
  const nitroApp = {
    hooks: { hook: (name: string, fn: () => unknown) => void (name === 'close' && closeHooks.push(fn)) },
  }
  const run = new Function(
    'process',
    'globalThis',
    'console',
    SHUTDOWN_PLUGIN.replace('export default function', 'return function'),
  )(fakeProcess, globalThis, { error: (...args: unknown[]) => events.push('error ' + String(args[1])) }) as (
    app: typeof nitroApp,
  ) => void

  run(nitroApp)

  return { listeners, events, close: () => closeHooks.forEach((fn) => fn()) }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const shutdownHook = (fn: () => unknown) =>
  void ((globalThis as { __rscKitShutdown?: () => unknown }).__rscKitShutdown = fn)

describe('stopping a built server', () => {
  test("on Nitro's close, after the drain: calls shutdown() and exits 0", async () => {
    const { listeners, events, close } = plugin()
    shutdownHook(async () => void events.push('shutdown'))

    expect(Object.keys(listeners).sort()).toEqual(['SIGINT', 'SIGTERM'])

    listeners.SIGTERM!()
    await wait(20)
    expect(events).toEqual([]) // the signal alone waits for the drain

    close()
    close() // a second close does not start a second stop
    await wait(20)
    expect(events).toEqual(['shutdown', 'exit 0'])
  })

  test('without a close - srvx leaves signals alone under CI - the drain window is waited out', async () => {
    const { listeners, events } = plugin({ SERVER_SHUTDOWN_TIMEOUT: '0.05' })
    shutdownHook(async () => void events.push('shutdown'))

    listeners.SIGTERM!()
    listeners.SIGINT!() // a second signal does not start a second wait
    await wait(400)
    expect(events).toEqual([])

    await wait(900)
    expect(events).toEqual(['shutdown', 'exit 0'])
  })

  test('a shutdown() that hangs cannot hold the process', async () => {
    const { events, close } = plugin({ RSC_SHUTDOWN_TIMEOUT: '0.1' })
    shutdownHook(() => new Promise(() => {}))

    close()
    await wait(250)
    expect(events).toEqual(['exit 0'])
  })

  test('a shutdown() that throws is reported, and the process still exits', async () => {
    const { events, close } = plugin()
    shutdownHook(() => {
      throw new Error('pool already closed')
    })

    close()
    await wait(20)
    expect(events).toEqual(['error Error: pool already closed', 'exit 0'])
  })
})
