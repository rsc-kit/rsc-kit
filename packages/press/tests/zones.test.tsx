// Date fields in the server's zone: TZ, UTC when unset. bun test runs in UTC,
// so a test that wants another zone says it and puts UTC back.

import { afterEach, describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { CellProps, FormProps } from '../src/admin/theme'
import { dayOf as dayShown, daysIn, here, instantOf, localOf, timeOf } from '../src/dates'
import { memorySource } from '../src/memory'
import { dayOf, defineResource, fieldsOf, parse } from '../src/resource'
import type { SourceContext, Tenant } from '../src/resource'
import { saveRecord } from './acting'
import { draw } from './draw'
import { theme } from './theme'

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
  test("shows text as the day it says, whatever the zone - an API's midnight UTC included", () => {
    expect(dayShown('2026-12-01', 'America/Jamaica')).toBe('2026-12-01')
    expect(dayShown('2026-12-01T00:00:00.000000Z', 'America/Jamaica')).toBe('2026-12-01')
  })

  test("shows a driver's Date, midnight where the server is, as that day", () => {
    expect(dayShown(new Date('2026-11-30T22:00:00Z'), 'Africa/Johannesburg')).toBe('2026-12-01')
    expect(dayShown(new Date('2026-12-01T05:00:00Z'), 'America/Jamaica')).toBe('2026-12-01')
  })

  test('filters by the day its column shows: a plain date is that day, an instant falls on its day in the zone', () => {
    expect(dayOf(new Date('2026-11-30T22:00:00Z'), 'Africa/Johannesburg')).toBe('2026-12-01')
    expect(dayOf('2026-11-30T22:00:00Z', 'Africa/Johannesburg')).toBe('2026-12-01')
    expect(dayOf('2026-11-30', 'Africa/Johannesburg')).toBe('2026-11-30')
    expect(dayOf('2026-13-45', 'Africa/Johannesburg')).toBe('2026-13-45')
    expect(dayOf('not a day')).toBeNull()
  })
})

describe('a date cell', () => {
  test('a datetime column has the time too, in the zone it is shown in', async () => {
    const { Cell } = await import('../src/shadcn/pages')
    const { english: messages } = await import('../src/admin/messages')
    const text = (node: unknown) => renderToStaticMarkup(node as ReactElement).replace(/<[^>]*>/g, '')
    const cell = (value: unknown, extra = {}) =>
      text(Cell({ format: 'datetime', value, timeZone: 'America/Jamaica', messages, ...extra })).replace(/\u202f/g, ' ')

    expect(cell('2026-12-01T03:05:00Z')).toMatch(/^Nov 30, 2026(,| at) 10:05 PM$/)
    expect(cell(new Date('2026-12-01T14:00:00Z'), { locale: 'de-DE' })).toMatch(/^01\.12\.2026(,| um) 09:00$/)
    // A plain date has no time to show.
    expect(cell('2026-12-01')).toBe('Dec 1, 2026')
  })

  test("a time field reads a schema's time format, and shows a database's time without its seconds", () => {
    const schema = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value: unknown) => ({ value }),
        jsonSchema: {
          input: () => ({ type: 'object', properties: { opens: { type: 'string', format: 'time' } } }),
        },
      },
    }

    expect(fieldsOf(schema as never)[0]!.type).toBe('time')
    expect(timeOf('09:00:00')).toBe('09:00')
    expect(timeOf('09:00:30')).toBe('09:00:30')
    expect(timeOf(null)).toBe('')
  })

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

describe("a range's days as instants", () => {
  test('are from the start of the first to the end of the last, in the zone', () => {
    expect(daysIn({ from: '2026-12-01', to: '2026-12-31' }, 'America/Jamaica')).toEqual({
      start: new Date('2026-12-01T05:00:00Z'),
      end: new Date('2027-01-01T05:00:00Z'),
    })
    expect(daysIn({ to: '2026-12-31' })).toEqual({ end: new Date('2027-01-01T00:00:00Z') })
    expect(daysIn({}, 'America/Jamaica')).toEqual({})
  })

  test('are as long as the day is where the clocks change', () => {
    // New York's 8 March 2026 is 23 hours long; its 1 November is 25.
    const hours = (day: string) => {
      const { start, end } = daysIn({ from: day, to: day }, 'America/New_York')

      return (end!.getTime() - start!.getTime()) / 3_600_000
    }

    expect([hours('2026-03-08'), hours('2026-11-01'), hours('2026-07-01')]).toEqual([23, 25, 24])
    // Santiago's clocks go from midnight to one on 6 September 2026: the day starts at one.
    expect(daysIn({ from: '2026-09-06' }, 'America/Santiago').start).toEqual(new Date('2026-09-06T04:00:00Z'))
  })
})

describe("a panel's timeZone", () => {
  type Row = { id: number; name: string; at: string }
  const schema = z.object({
    name: z.string(),
    at: z.iso.datetime(),
    slots: z.array(z.object({ opens: z.iso.datetime() })).optional(),
  })
  const zones: Record<string, string> = { kingston: 'America/Jamaica', delhi: 'Asia/Kolkata' }

  const made = (path: string, timeZone: Parameters<typeof definePanel>[0]['timeZone'], tenant: Tenant | null) => {
    const saved: unknown[] = []
    const told: SourceContext[] = []
    const forms: FormProps[] = []
    const cells: CellProps[] = []
    const rows: Row[] = [{ id: 1, name: 'Sale', at: '2026-12-01T03:00:00Z' }]
    const source = memorySource<Row, z.infer<typeof schema>>(rows, 'id', (id, { name, at }) => ({ id, name, at }))
    const events = defineResource<Row>()({
      name: 'events',
      key: 'id',
      title: 'name',
      source: {
        ...source,
        find: async (id, context) => (told.push(context), source.find(id, context)),
        create: async (values) => (saved.push(values), rows[0]!),
      },
      table: (col) => [col.text('name'), col.date('at')],
      form: schema,
      view: { show: (col) => [col.date('at')] },
      can: { update: false },
    })
    const panel = definePanel({
      theme: {
        ...theme,
        Form: (props) => (forms.push(props), null),
        Cell: (props) => (cells.push(props), null),
        View: ({ entries }) => entries.map((entry) => entry.value),
      },
      path,
      resources: [events],
      timeZone,
      ...(tenant ? { tenancy: { tenants: () => [tenant], current: () => tenant, switch: () => {} } } : {}),
    })
    const page = (at: string, of: () => unknown) =>
      withRequest(new Request(`http://panel.test${path}/events/${at}`), () => withCache(() => draw(of() as never)))

    return {
      saved,
      told,
      forms,
      cells,
      create: () =>
        page('new', () =>
          panel.Create({
            params: Promise.resolve({ resource: 'events' }),
            searchParams: Promise.resolve(undefined as never),
          }),
        ),
      show: () =>
        page('1', () =>
          panel.Edit({
            params: Promise.resolve({ resource: 'events', id: '1' }),
            searchParams: Promise.resolve(undefined as never),
          }),
        ),
    }
  }

  const sent = () =>
    form([
      ['name', 'Sale'],
      ['at', '2026-12-01T09:00'],
    ])

  test("is where a tenant's date and time fields are typed, shown and saved", async () => {
    for (const [id, at] of [
      ['kingston', '2026-12-01T14:00:00Z'],
      ['delhi', '2026-12-01T03:30:00Z'],
    ] as const) {
      const { create, forms, saved } = made(`/z-${id}`, async ({ tenant }) => zones[tenant!.id], { id, name: id })

      await create()

      const fields = forms[0]!.fields

      expect(fields.find((field) => field.name === 'at')!.zone).toBe(zones[id])
      expect(fields.find((field) => field.name === 'slots')!.blocks![0]!.fields[0]!.zone).toBe(zones[id])

      await saveRecord(`/z-${id}`, 'events', null, sent()).catch(() => {})
      expect(saved).toMatchObject([{ name: 'Sale', at }])
    }
  })

  test('is told to the source and to a date cell', async () => {
    const { show, told, cells } = made('/z-told', 'America/Jamaica', null)

    await show()
    expect(told[0]).toEqual({ tenant: null, timeZone: 'America/Jamaica' })
    expect(cells[0]!.timeZone).toBe('America/Jamaica')

    const { Cell } = await import('../src/shadcn/pages')
    const text = (element: unknown) => String((element as ReactElement<{ children: unknown }>).props.children)

    expect(text(Cell(cells[0]!))).toBe('Nov 30, 2026')
  })

  test("is the server's when it answers nothing, and refused when it is no zone", async () => {
    const { show, told } = made('/z-none', () => null, null)

    await show()
    expect(told[0]!.timeZone).toBe(here())
    expect(() => made('/z-typo', 'America/Kingston', null)).toThrow(/timeZone is "America\/Kingston"/)
    // From a settings form that let it in: said, rather than read as another zone.
    await expect(made('/z-stored', () => 'Kingston', null).create()).rejects.toThrow(/timeZone is "Kingston"/)
  })

  test("a range filter's days are the zone's in memorySource", async () => {
    const source = memorySource<Row, never>([{ id: 1, name: 'Sale', at: '2026-12-01T03:00:00Z' }], 'id', () => null!)
    const found = async (day: string, timeZone?: string) =>
      (
        await source.list(
          { dir: 'asc', page: 1, perPage: 10, filters: {}, searchable: [], between: { at: { from: day, to: day } } },
          { tenant: null, timeZone },
        )
      ).rows.length

    expect(await found('2026-11-30', 'America/Jamaica')).toBe(1)
    expect(await found('2026-12-01', 'America/Jamaica')).toBe(0)
    expect(await found('2026-12-01')).toBe(1)
  })
})
