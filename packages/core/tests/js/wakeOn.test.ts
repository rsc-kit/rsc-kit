/**
 * Waking the server: wakeOn turning a listener's signal into an ask, rather
 * than waiting for the next interval.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { changes, configureChanged, installVersionSource, resetChanges, sign, wakeOn } from '../../src/changed'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('wakeOn.test.ts')

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms))

describe('wakeOn', () => {
  afterEach(() => {
    installVersionSource(null)
    resetChanges()
  })

  test('a wake makes the renderer ask now, not on its next interval', async () => {
    configureChanged({ secret: 'wake-test' })

    let asks = 0

    // A store that answers at once rather than waiting for a change.
    installVersionSource({
      changed: async () => {
        asks++
        return {}
      },
      bump: () => {},
    })

    let wake: (() => void) | null = null

    wakeOn((w) => {
      wake = w
    })

    const controller = new AbortController()
    const response = await changes(
      new Request(
        'https://app.test/_rsc/changes?w=' +
          encodeURIComponent(JSON.stringify([['inbox:7', 0, await sign('inbox:7')]])),
        {
          signal: controller.signal,
        },
      ),
    )

    try {
      await settle(150)
      const before = asks

      // With something to wake it, nothing is asked on a two-second timer.
      await settle(2_300)
      expect(asks).toBe(before)

      wake!()
      await settle(150)
      expect(asks).toBe(before + 1)
    } finally {
      controller.abort()
      await response.body?.cancel().catch(() => {})
    }
  })
})
