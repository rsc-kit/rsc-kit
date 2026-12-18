import type { ComponentType } from 'react'
import type { Field, FormSection } from '../resource.js'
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
  /** The sections one at a time, a Next between them: a form that creates, with `steps`. */
  steps?: boolean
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
