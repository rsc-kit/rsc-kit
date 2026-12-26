'use client'

import { useMemo } from 'react'
import type { RefObject } from 'react'
import type { BrowserChecks, Field } from '../resource.js'
import { format } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'
import { valuesFrom } from '../values.js'
import { controlsOf } from './fields.js'
import { useMessages } from './messages.js'

type Issue = { message: string; path: PropertyKey[] }
type Result = { value: unknown } | { issues: Issue[] }
type Check = { '~standard': { version: 1; vendor: string; validate: (value: unknown) => Result | Promise<Result> } }
type Property = Record<string, unknown>
type Validator = {
  '~standard': {
    validate: (value: unknown) => { issues?: ReadonlyArray<{ message: string; path: ReadonlyArray<PropertyKey> }> }
  }
}

/**
 * The schema's own checks, run in the browser before anything is sent: a
 * Standard Schema to hand `<Form schema>`, or nothing when the server sent no
 * checks.
 *
 * It reads the form itself, through valuesFrom - the save's own reading - so
 * a number is a number, a toggle a boolean and a field a condition hides is
 * not there, exactly as the server will see them. The value the form decoded
 * is not used: it knows nothing of press's fields.
 *
 * A courtesy, never a control: the server checks again. So anything that
 * goes wrong here - a keyword the checker cannot read, a value it chokes on -
 * passes, rather than holding a form the server would take.
 */
export function useBrowserCheck(
  checks: BrowserChecks | undefined,
  form: RefObject<HTMLFormElement | null>,
  fields: Field[],
): Check | undefined {
  const messages = useMessages()

  return useMemo(
    () =>
      checks
        ? browserCheck(
            checks,
            () => (form.current ? new FormData(form.current) : null),
            fields,
            messages,
            () => (form.current ? controlsOf(form.current) : null),
          )
        : undefined,
    [checks, form, fields, messages],
  )
}

/** The check useBrowserCheck makes; apart, for a test with no React. */
export function browserCheck(
  checks: BrowserChecks,
  read: () => FormData | null,
  fields: Field[],
  messages: Messages,
  /** Every control, the disabled too, which FormData leaves out: an amount is in a currency nobody can change. */
  held: () => FormData | null = () => null,
): Check {
  let validators: Promise<Checker[]> | null = null

  // Each property its own validator, and each field of a list's rows: one
  // the checker cannot read is left out, and the rest still check. Loaded on
  // the first check, not with the page.
  const load = () =>
    (validators ??= import('json-schema-to-standard')
      .then(({ fromJsonSchema }) => {
        const validator = (
          name: string,
          property: Property,
          field: Field | undefined,
          rows = false,
        ): Validator | null => {
          try {
            const schema = {
              type: 'object',
              properties: { [name]: property },
              ...(checks.schema.$defs === undefined ? {} : { $defs: checks.schema.$defs }),
              ...(checks.schema.definitions === undefined ? {} : { definitions: checks.schema.definitions }),
            }

            return fromJsonSchema(schema as never, {
              messages: messagesFor(
                name,
                property,
                messages,
                field?.patternMessage ?? (field?.type === 'color' ? messages.checkColor : undefined),
                rows,
              ),
              // An empty list is posted as [] and the server counts it: a
              // .min(1) refuses it there, so it is no missing value here.
              emptyIsMissing: !isList(property),
            }) as Validator
          } catch {
            return null
          }
        }

        return Object.entries(checks.schema.properties).flatMap(([name, value]): Checker[] => {
          const property = value as Property
          const rows = rowsOf(property)
          const field = fields.find((one) => one.name === name)

          if (!rows) {
            const own = validator(name, property, field)

            return own ? [{ name, own, rows: [] }] : []
          }

          // A list: its own count checked whole, each row's fields apart.
          const { items: _, ...counted } = property
          const own = validator(name, counted, field, true)

          return [
            {
              name,
              own,
              rows: Object.entries(rows).flatMap(([inner, schema]): [string, Validator][] => {
                const drawn = field?.blocks?.[0]?.fields.find((one) => one.name === inner)
                const check = validator(inner, schema as Property, drawn)

                return check ? [[inner, check]] : []
              }),
            },
          ]
        })
      })
      .catch(() => {
        validators = null

        return []
      }))

  return {
    '~standard': {
      version: 1,
      vendor: 'press',
      validate: async () => {
        try {
          const posted = read()

          if (!posted) return { value: {} }

          const shown = held()
          const values = valuesFrom({ fields }, posted, checks.editing, (name) => shown?.get(name))
          const issues: Issue[] = []

          for (const { name, own, rows } of await load()) {
            if (!(name in values)) continue

            // Under the field, whatever part of it was wrong: the form shows
            // errors by field name, and one keyed `tags.1` would hold the
            // submit with nothing on screen to say why.
            const first = own && firstIssue(own, name, values[name])

            if (first) issues.push({ message: first, path: [name] })

            const list = values[name]

            if (rows.length === 0 || !Array.isArray(list)) continue

            // A row's field under its own name, `items.0.title`, as the row
            // posts it and the server keys its refusal.
            for (const [index, row] of list.entries()) {
              if (!row || typeof row !== 'object') continue

              for (const [inner, check] of rows) {
                if (!(inner in row)) continue

                const message = firstIssue(check, inner, (row as Record<string, unknown>)[inner])

                if (message) issues.push({ message, path: [name, index, inner] })
              }
            }
          }

          return issues.length > 0 ? { issues } : { value: values }
        } catch {
          return { value: {} }
        }
      },
    },
  }
}

/** One property's validator, and for a list each of its rows' fields'. */
type Checker = { name: string; own: Validator | null; rows: [string, Validator][] }

/** A list's row fields, when the property is a list of rows rather than of picks. */
function rowsOf(property: Property): Record<string, unknown> | null {
  const items = property.items as Property | undefined
  const rows = items && typeof items === 'object' ? items.properties : undefined

  return rows && typeof rows === 'object' ? (rows as Record<string, unknown>) : null
}

/** Whether a property is a list: its count is checked even when empty. */
function isList(property: Property): boolean {
  return (Array.isArray(property.type) ? property.type : [property.type]).includes('array')
}

/** What is wrong with one value, if anything: the first thing. */
function firstIssue(validator: Validator, name: string, value: unknown): string | undefined {
  return validator['~standard'].validate({ [name]: value }).issues?.[0]?.message
}

/** The panel's words for one field's limits, the limits filled in. */
function messagesFor(
  name: string,
  property: Property,
  messages: Messages,
  patternMessage: string | undefined,
  rows = false,
): Record<string, Record<string, string>> {
  const said = (schema: Property): Record<string, string> => {
    const number = (key: string) => (typeof schema[key] === 'number' ? String(schema[key]) : '')
    const format_ = schema.format
    const formatted =
      format_ === 'email'
        ? messages.checkEmail
        : format_ === 'uri' || format_ === 'url'
          ? messages.checkUrl
          : format_ === 'date' || format_ === 'date-time' || format_ === 'time'
            ? messages.checkDate
            : format_ === 'color'
              ? messages.checkColor
              : messages.checkInvalid

    return {
      type: (Array.isArray(schema.type) ? schema.type : [schema.type]).some(
        (type) => type === 'number' || type === 'integer',
      )
        ? messages.checkNumber
        : messages.checkInvalid,
      enum: messages.checkChoice,
      const: messages.checkChoice,
      anyOf: messages.checkInvalid,
      oneOf: messages.checkInvalid,
      // A validator's email is a format and the pattern it checks it with: one message for both.
      pattern: patternMessage ?? formatted,
      format: formatted,
      minLength: format(messages.checkMinLength, { min: number('minLength') }),
      maxLength: format(messages.checkMaxLength, { max: number('maxLength') }),
      minimum: format(messages.checkMinimum, { min: number('minimum') }),
      maximum: format(messages.checkMaximum, { max: number('maximum') }),
      exclusiveMinimum: format(messages.checkAbove, { min: number('exclusiveMinimum') }),
      exclusiveMaximum: format(messages.checkBelow, { max: number('exclusiveMaximum') }),
      multipleOf: format(messages.checkMultipleOf, { step: number('multipleOf') }),
      // A list of rows is added to, a several-pick select chosen from.
      minItems: format(rows ? messages.checkMinRows : messages.checkMinItems, { min: number('minItems') }),
      maxItems: format(rows ? messages.checkMaxRows : messages.checkMaxItems, { max: number('maxItems') }),
      uniqueItems: messages.checkUnique,
      false: messages.checkInvalid,
    }
  }
  const items = property.items

  return {
    [name]: said(property),
    ...(items && typeof items === 'object' ? { [`${name}.*`]: said(items as Property) } : {}),
  }
}
