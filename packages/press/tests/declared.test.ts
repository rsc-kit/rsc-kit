// Every action press exports is declared, and the panel's are guarded: a
// stranger probing one - no session, no arguments - is turned away before
// anything runs. The build refuses an app whose actions are not declared, so
// press's own must be.
import { describe, expect, test } from 'bun:test'
import { actionStanding, probeAction } from '@rsc-kit/core/action'
import * as admin from '../src/admin/actions'
import * as forms from '../src/forms/actions'

const exported = { ...admin, ...forms } as Record<string, unknown>

describe("press's actions", () => {
  test('are each guarded or public, and public only where anyone may call them', () => {
    const standings = Object.fromEntries(
      Object.entries(exported)
        .filter(([, value]) => typeof value === 'function')
        .map(([name, value]) => [name, actionStanding(value)]),
    )

    expect(Object.values(standings)).not.toContain('undeclared')
    expect(
      Object.keys(standings)
        .filter((name) => standings[name] === 'public')
        .sort(),
    ).toEqual(['keepFormUpload', 'signFormUpload', 'signOut', 'submitForm'])
  })

  test('a probe of a panel action, with nothing to say which panel, is refused', async () => {
    for (const [name, value] of Object.entries(exported)) {
      if (actionStanding(value) !== 'guarded') continue

      expect([name, await probeAction(value)]).toEqual([name, 'refused'])
    }
  })
})
