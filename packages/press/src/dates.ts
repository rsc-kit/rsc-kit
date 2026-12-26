/**
 * A date and time field's two spellings. The browser's datetime-local input
 * reads and writes `2026-11-30T10:30`, with no zone; a schema's date-time is
 * an instant, `2026-11-30T10:30:00Z`. The browser's zone is the visitor's,
 * which the server cannot know, so the field is in the panel's `timeZone`, or
 * the server's: the zone its `TZ` says, UTC when it says none. Typed in that
 * zone, saved as the instant, shown in that zone again.
 */

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

/** The zone this process runs in: `TZ`, or UTC. Read on the server; a field carries it to the browser. */
export function here(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

const utc = (zone: string) => zone === 'UTC' || zone === 'Etc/UTC'

// One formatter per zone: a form of twenty dates is one Intl.DateTimeFormat.
const walls = new Map<string, Intl.DateTimeFormat>()

/** An instant's wall-clock time in a zone, to the minute, as a datetime-local input writes it. */
function wallOf(at: Date, zone: string): string {
  if (utc(zone)) return at.toISOString().slice(0, 16)

  let wall = walls.get(zone)

  if (!wall) {
    wall = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    walls.set(zone, wall)
  }

  const part = Object.fromEntries(wall.formatToParts(at).map((piece) => [piece.type, piece.value]))

  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`
}

/** How far a zone is ahead of UTC at an instant, in milliseconds. */
function offsetAt(at: number, zone: string): number {
  return Date.parse(`${wallOf(new Date(at), zone)}:00Z`) - Math.floor(at / 60_000) * 60_000
}

/** Throws for a zone Intl does not know: a typo, or a value a settings form let in. */
export function knownZone(zone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
  } catch {
    throw new Error(
      `[press] timeZone is ${JSON.stringify(zone)}, which is not a time zone's name, like 'America/Jamaica'`,
    )
  }

  return zone
}

/**
 * A date range's days as instants, for a source whose column is a timestamp:
 * from `start`, up to and not including `end`. The days are the zone's -
 * `context.timeZone`, or the server's.
 *
 *     const { start, end } = daysIn(between.createdAt, context.timeZone)
 */
export function daysIn(
  { from, to }: { from?: string; to?: string },
  zone: string = here(),
): { start?: Date; end?: Date } {
  return { ...(from ? { start: startOf(from, zone) } : {}), ...(to ? { end: startOf(dayAfter(to), zone) } : {}) }
}

const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

function startOf(day: string, zone: string): Date {
  const at = new Date(instantOf(`${day}T00:00`, zone))

  // Where the clocks go forward at midnight, the day starts at one.
  return dayIn(at, zone) < day ? new Date(at.getTime() + 3_600_000) : at
}

/** What a datetime-local input sent, as the instant a schema expects, read in the field's zone. Anything else is left for the schema to refuse. */
export function instantOf(value: string, zone = 'UTC'): string {
  if (!LOCAL.test(value)) return value

  const written = `${value.length === 16 ? `${value}:00` : value}Z`

  if (utc(zone)) return written

  // The wall time read as UTC, moved back by the zone's offset - asked again
  // at the result, so a time beside a clock change lands on the right side.
  const wall = Date.parse(written)
  const at = wall - offsetAt(wall - offsetAt(wall, zone), zone)

  return new Date(at).toISOString().replace('.000Z', 'Z')
}

/** A saved instant as a datetime-local input shows it: to the minute, in the field's zone. */
export function localOf(value: unknown, zone = 'UTC'): string {
  const text = value instanceof Date ? (Number.isNaN(value.getTime()) ? '' : value.toISOString()) : String(value ?? '')

  // Already a wall time, with no zone to move it from.
  if (LOCAL.test(text)) return text.slice(0, 16)

  const date = text === '' ? null : new Date(text)

  return date && !Number.isNaN(date.getTime()) ? wallOf(date, zone) : ''
}

/** The day an instant falls on in a zone, YYYY-MM-DD. */
export function dayIn(at: Date, zone: string): string {
  return wallOf(at, zone).slice(0, 10)
}

/**
 * A saved date as a date input shows it. Text is the day it starts with:
 * an API sends a date as `2026-11-30`, or as that midnight in UTC, and
 * read in another zone it would be the
 * day before. A Date is what a driver in this process made of a DATE
 * column, midnight where the server is, so its day is the field's zone's.
 */
export function dayOf(value: unknown, zone = 'UTC'): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : dayIn(value, zone)

  return String(value ?? '').slice(0, 10)
}

/** What a time input shows of a time of day: a database's 09:00:00 without the seconds it was never given. */
export function timeOf(value: unknown): string {
  return String(value ?? '').replace(/^(\d{2}:\d{2}):00(\.0+)?$/, '$1')
}
