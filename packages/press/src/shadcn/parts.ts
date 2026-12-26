import { OFFERED } from '../admin/offered.js'
import type { Field, Filter } from '../resource.js'
import { BlocksField } from './field-blocks.js'
import { Checkboxes } from './field-checkboxes.js'
import { ColorControl } from './field-color.js'
import { CustomField } from './field-custom.js'
import { FileControl } from './field-file.js'
import { LinesField } from './field-lines.js'
import { MoneyControl } from './field-money.js'
import { NumberControl } from './field-number.js'
import { PairsField } from './field-pairs.js'
import { MultiplePicker, Picker } from './field-picker.js'
import { SecretControl } from './field-secret.js'
import { SelectControl } from './field-select.js'
import { SwitchControl } from './field-switch.js'
import { TableFilter } from './table-filter.js'

/**
 * The code a form or a table is about to draw, named by the server.
 *
 * fields.tsx loads each control with lazy(), so a form ships only those it
 * has. But the browser learns of them one at a time: it renders as far as the
 * first, downloads it, renders to the next, and ten kinds of field were ten
 * round trips before the form took a click. A client component named in the
 * payload is preloaded by the document, and comes with a prefetched page. So
 * the server, which knows the fields, names theirs; nothing reads the prop.
 */
const CONTROLS: Partial<Record<Field['type'], unknown>> = {
  blocks: BlocksField,
  checkboxes: SelectControl,
  color: ColorControl,
  custom: CustomField,
  file: FileControl,
  image: FileControl,
  keyvalue: PairsField,
  lines: LinesField,
  list: BlocksField,
  money: MoneyControl,
  number: NumberControl,
  secret: SecretControl,
  select: SelectControl,
  toggle: SwitchControl,
}

/** Every step's too: the ones not reached are in the page, hidden, and the form takes a click once all of it is drawn. */
export const formParts = (fields: Field[]): unknown[] => [...controls(fields)]

function controls(fields: Field[], found = new Set<unknown>()): Set<unknown> {
  for (const field of fields) {
    const control = CONTROLS[field.type]

    if (control) found.add(control)

    if (control === SelectControl) {
      if (field.type === 'checkboxes' && !field.more) found.add(Checkboxes)
      else if (field.more ? field.fetchChoices : (field.options?.length ?? 0) > OFFERED) {
        found.add(field.multiple ? MultiplePicker : Picker)
      }
    }

    for (const block of field.blocks ?? []) controls(block.fields, found)
  }

  return found
}

export function filterParts(filters: Filter[]): unknown[] {
  if (filters.length === 0) return []

  return filters.some((filter) =>
    'more' in filter && filter.more ? filter.fetchChoices : 'options' in filter && filter.options.length > OFFERED,
  )
    ? [TableFilter, Picker]
    : [TableFilter]
}
