'use client'

import { useMemo } from 'react'
import type { RefObject } from 'react'
import type { BrowserChecks, Field } from '../resource.js'
import { format } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'
import { valuesFrom } from '../values.js'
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
        ? browserCheck(checks, () => (form.current ? new FormData(form.current) : null), fields, messages)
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
): Check {
  let validators: Promise<[string, Validator][]> | null = null

  // Each property its own validator: one the checker cannot read is left
  // out, and the rest still check. Loaded on the first check, not with the page.
  const load = () =>
    (validators ??= import('json-schema-to-standard')
      .then(({ fromJsonSchema }) =>
        Object.entries(checks.schema.properties).flatMap(([name, property]): [string, Validator][] => {
          try {
            const schema = {
              type: 'object',
              properties: { [name]: property },
              ...(checks.schema.$defs === undefined ? {} : { $defs: checks.schema.$defs }),
              ...(checks.schema.definitions === undefined ? {} : { definitions: checks.schema.definitions }),
            }

            return [
              [
                name,
                fromJsonSchema(schema as never, {
                  messages: messagesFor(name, property as Property, messages),
                  emptyIsMissing: true,
                }) as Validator,
              ],
            ]
          } catch {
            return []
          }
        }),
      )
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

          const values = valuesFrom({ fields }, posted, checks.editing)
          const issues: Issue[] = []

          for (const [name, validator] of await load()) {
            if (!(name in values)) continue

            // Under the field, whatever part of it was wrong: the form shows
            // errors by field name, and one keyed `tags.1` would hold the
            // submit with nothing on screen to say why.
            const [first] = validator['~standard'].validate({ [name]: values[name] }).issues ?? []

            if (first) issues.push({ message: first.message, path: [name] })
          }

          return issues.length > 0 ? { issues } : { value: values }
        } catch {
          return { value: {} }
        }
      },
    },
  }
}

/** The panel's words for one field's limits, the limits filled in. */
function messagesFor(name: string, property: Property, messages: Messages): Record<string, Record<string, string>> {
  const said = (schema: Property): Record<string, string> => {
    const number = (key: string) => (typeof schema[key] === 'number' ? String(schema[key]) : '')
    const format_ = schema.format
    const formatted =
      format_ === 'email'
        ? messages.checkEmail
        : format_ === 'uri' || format_ === 'url'
          ? messages.checkUrl
          : format_ === 'date' || format_ === 'date-time'
            ? messages.checkDate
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
      pattern: formatted,
      format: formatted,
      minLength: format(messages.checkMinLength, { min: number('minLength') }),
      maxLength: format(messages.checkMaxLength, { max: number('maxLength') }),
      minimum: format(messages.checkMinimum, { min: number('minimum') }),
      maximum: format(messages.checkMaximum, { max: number('maximum') }),
      exclusiveMinimum: format(messages.checkAbove, { min: number('exclusiveMinimum') }),
      exclusiveMaximum: format(messages.checkBelow, { max: number('exclusiveMaximum') }),
      multipleOf: format(messages.checkMultipleOf, { step: number('multipleOf') }),
      minItems: format(messages.checkMinItems, { min: number('minItems') }),
      maxItems: format(messages.checkMaxItems, { max: number('maxItems') }),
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
