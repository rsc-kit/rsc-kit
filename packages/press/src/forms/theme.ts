import type { ComponentType } from 'react'
import type { BrowserChecks, Field, FormSection, StepsOption } from '../resource.js'
import type { UploadActions } from '../uploads.js'

/**
 * What a theme draws for a blueprint's form. As with a panel, every prop is
 * data, a bound server action or a string - never a component - so the form
 * may be a client component, and it is: it shows the browser's checks and the
 * server's refusals under their fields.
 */
export interface FormsTheme {
  BlueprintForm: ComponentType<FormProps>
}

export interface FormProps {
  /** Checks and sends the form. A refusal is a 422 whose messages belong under their fields. */
  action: (form: FormData) => Promise<unknown>
  fields: Field[]
  /** What each field starts as: the record being edited, or nothing. */
  values: Record<string, unknown>
  /**
   * For a control that uploads as a file is chosen - a field with `direct`, a
   * custom field's `upload`. Absent when the form has none.
   */
  uploads?: UploadActions
  /** The submit button's words: Send message, Save. */
  submit: string
  /** Headings over the fields; absent for one plain list. */
  sections?: FormSection[]
  /** The sections one at a time, a Next between them: a form that creates, with `steps`. `{ server: false }`: Next checks in the browser alone. */
  steps?: StepsOption
  /**
   * The fields checked with the server as they are left: every one, or those
   * named. Absent when the form is checked with the server only when sent,
   * and at a step's Next.
   */
  precognitive?: true | string[]
  /**
   * What the browser checks the values against before anything is sent:
   * useBrowserCheck() from `@rsc-kit/press/shadcn` makes it the Standard
   * Schema to hand `<Form schema>`. Absent when the schema cannot describe
   * itself, or the form has nothing the browser can check.
   */
  checks?: BrowserChecks
  /**
   * What the visitor reads once it is sent, in place of the form. Absent when
   * the form redirects instead.
   */
  done?: string
  /**
   * The name of a field people never see and bots fill in. The theme renders
   * `<Honeypot name={honeypot} />` from `@rsc-kit/core/honeypot`, and a
   * submission with it filled is thanked and dropped before the action runs.
   * Absent for a blueprint that turned it off.
   */
  honeypot?: string
}
