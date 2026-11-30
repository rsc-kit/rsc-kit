/**
 * A date and time field's two spellings. The browser's datetime-local input
 * reads and writes `2026-11-30T10:30`, with no zone; a schema's date-time is
 * an instant, `2026-11-30T10:30:00Z`. The server cannot know the visitor's
 * zone, so the field is in UTC both ways: what is typed is what is saved, and
 * what is saved is what is shown.
 */

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

/** What a datetime-local input sent, as the instant a schema expects. Anything else is left for the schema to refuse. */
export function instantOf(value: string): string {
  if (!LOCAL.test(value)) return value

  return `${value.length === 16 ? `${value}:00` : value}Z`
}

/** A saved instant as a datetime-local input shows it: to the minute, in UTC. */
export function localOf(value: unknown): string {
  const text = value instanceof Date ? (Number.isNaN(value.getTime()) ? '' : value.toISOString()) : String(value ?? '')

  if (LOCAL.test(text)) return text.slice(0, 16)

  const date = text === '' ? null : new Date(text)

  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 16) : ''
}

/** A saved date, or instant, as a date input shows it. */
export function dayOf(value: unknown): string {
  return (value instanceof Date ? (Number.isNaN(value.getTime()) ? '' : value.toISOString()) : String(value ?? '')).slice(0, 10)
}
