// Date fields in the server's zone: TZ, UTC when unset. bun test runs in UTC,
// so a test that wants another zone says it and puts UTC back.

import { afterEach, describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import * as z from 'zod'
import { dayOf as dayShown, here, instantOf, localOf } from '../src/dates'
import { dayOf, fieldsOf, parse } from '../src/resource'

const form = (entries: [string, string][]) => {
  const data = new FormData()

  for (const [name, value] of entries) data.append(name, value)

  return data
}

const inZone = <T,>(zone: string, run: () => T): T => {
  process.env.TZ = zone

  try {
    return run()
  } finally {
    process.env.TZ = 'UTC'
  }
}

afterEach(() => {
  process.env.TZ = 'UTC'
})

describe('a date and time field', () => {
  test('is in UTC when TZ says nothing, as it always was', () => {
    expect(here()).toMatch(/^(Etc\/)?UTC$/)
    expect(fieldsOf(z.object({ at: z.iso.datetime() }))[0]!.zone).toBe(here())
    expect(instantOf('2026-11-30T10:30')).toBe('2026-11-30T10:30:00Z')
  })

  test("takes the server's TZ, and reads what is typed there as the instant", async () => {
    const schema = z.object({ at: z.iso.datetime(), on: z.iso.date() })
    const fields = inZone('America/Jamaica', () => fieldsOf(schema))

    expect(fields.map((field) => field.zone)).toEqual(['America/Jamaica', 'America/Jamaica'])
    // 9:00 in Kingston is 14:00 in UTC; the day typed is the day saved.
    expect(
      await parse(
        { schema, fields },
        form([
          ['at', '2026-12-01T09:00'],
          ['on', '2026-12-01'],
        ]),
      ),
    ).toEqual({
      ok: true,
      values: { at: '2026-12-01T14:00:00Z', on: '2026-12-01' },
    })
  })

  test('shows a saved instant in its zone, whatever it was saved as', () => {
    expect(localOf('2026-12-01T14:00:00Z', 'America/Jamaica')).toBe('2026-12-01T09:00')
    expect(localOf(new Date('2026-12-01T03:00:00Z'), 'America/Jamaica')).toBe('2026-11-30T22:00')
    expect(localOf('2026-12-01T14:00:00Z', 'Asia/Kolkata')).toBe('2026-12-01T19:30')
    // A wall time has no zone to move it from.
    expect(localOf('2026-12-01T09:00', 'America/Jamaica')).toBe('2026-12-01T09:00')
  })

  test('lands on the right side of a clock change', () => {
    // New York: EST (-5) before 8 March 2026 at 2:00, EDT (-4) after.
    expect(instantOf('2026-03-07T09:00', 'America/New_York')).toBe('2026-03-07T14:00:00Z')
    expect(instantOf('2026-03-09T09:00', 'America/New_York')).toBe('2026-03-09T13:00:00Z')
    expect(instantOf('2026-03-08T01:30', 'America/New_York')).toBe('2026-03-08T06:30:00Z')
    expect(instantOf('2026-03-08T03:30', 'America/New_York')).toBe('2026-03-08T07:30:00Z')

    for (const typed of ['2026-03-07T09:00', '2026-03-09T09:00', '2026-11-02T00:15', '2026-07-04T23:59']) {
      expect(localOf(instantOf(typed, 'America/New_York'), 'America/New_York')).toBe(typed)
    }
  })
})

describe('a date field', () => {
  test("shows text as the day it says, whatever the zone - a backend's midnight UTC included", () => {
    expect(dayShown('2026-12-01', 'America/Jamaica')).toBe('2026-12-01')
    expect(dayShown('2026-12-01T00:00:00.000000Z', 'America/Jamaica')).toBe('2026-12-01')
  })

  test("shows a driver's Date, midnight where the server is, as that day", () => {
    expect(dayShown(new Date('2026-11-30T22:00:00Z'), 'Africa/Johannesburg')).toBe('2026-12-01')
    expect(dayShown(new Date('2026-12-01T05:00:00Z'), 'America/Jamaica')).toBe('2026-12-01')
  })

  test('filters a Date by its day where the server is, and text by the day it says', () => {
    expect(dayOf(new Date('2026-11-30T22:00:00Z'), 'Africa/Johannesburg')).toBe('2026-12-01')
    expect(dayOf('2026-11-30T22:00:00Z', 'Africa/Johannesburg')).toBe('2026-11-30')
  })
})

describe('a date cell', () => {
  test('shows a plain date as that day on a server behind UTC', async () => {
    const { Cell } = await import('../src/shadcn/pages')
    const { english: messages } = await import('../src/admin/messages')
    const text = (element: unknown) => String((element as ReactElement<{ children: unknown }>).props.children)

    expect(inZone('America/Jamaica', () => text(Cell({ format: 'date', value: '2026-12-01', messages })))).toBe(
      'Dec 1, 2026',
    )
    // An instant is shown where the server is: 03:00 UTC is still the 30th in Kingston.
    expect(
      inZone('America/Jamaica', () => text(Cell({ format: 'date', value: '2026-12-01T03:00:00Z', messages }))),
    ).toBe('Nov 30, 2026')
  })
})
