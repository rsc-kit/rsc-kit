import type { Field, FormSchema, SourceContext } from '../resource.js'
import type { Facts } from '../conditions.js'

export interface FormHandle {
  name: string
  schema: FormSchema
  editSchema: FormSchema
  fields: Field[]
  editFields: Field[]
  create: ((values: Record<string, unknown>, context: SourceContext) => Promise<unknown>) | null
  update: ((values: Record<string, unknown>, key: string, context: SourceContext) => Promise<unknown>) | null
  redirect: string | null
  /** Whether a filled bot trap drops the submission. */
  honeypot: boolean
  /**
   * Whether a page can draw it, and so whether a post may reach it: a
   * blueprint with a theme. One without is a panel's form only, saved
   * through the panel's own action and behind the panel's authorize.
   */
  drawn: boolean
  /** The blueprint's facts for its conditions, where a page draws it; none when it gave none. */
  facts: () => Promise<Facts>
}

/**
 * Forms by name. An action receives a name, not a form - only what can be
 * serialised crosses to the browser and back - so the form is looked up here.
 * On globalThis because a dev server can evaluate this module more than once.
 */
const KEY = Symbol.for('@rsc-kit/press.forms')
const forms: Map<string, FormHandle> = ((globalThis as Record<symbol, unknown>)[KEY] ??= new Map()) as Map<
  string,
  FormHandle
>

export function registerForm(form: FormHandle): void {
  forms.set(form.name, form)
}

export function formNamed(name: string): FormHandle {
  const form = forms.get(name)

  if (!form)
    throw new Error(`[forms] no form named ${name}; defineBlueprint({ name: ${JSON.stringify(name)} }) has not run`)

  return form
}
