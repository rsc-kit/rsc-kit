import type { FormProps } from '../forms/theme.js'
import { BlueprintForm as Drawn } from './blueprint-form.js'
import { formParts } from './parts.js'

/** The form with its fields' controls named beside it: see parts.ts. */
export function BlueprintForm(form: FormProps) {
  return <Drawn {...form} {...{ parts: formParts(form.fields) }} />
}
