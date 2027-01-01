// Development only: a form given a starting value that none of its fields show.
//
// <Form> cannot reach an input another component renders, so `defaultValues`
// fills the ones that ask for it, with field() or useField(). A plain
// `<input name="name" />` beside it starts blank, and nothing said why.

import { createFormStore, type FormStore } from './formStore.js'

const said = new Set<string>()

/**
 * Warn about the controls that start without their value.
 *
 * Read from the page rather than from who called field(): a bound control has
 * its value as it mounts, so one without it is not bound.
 */
export function warnUnboundFields(form: HTMLFormElement, defaultValues: Record<string, unknown>, store: FormStore) {
  const defaults = createFormStore(defaultValues)
  const names = new Set<string>()

  for (const el of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    'input[name], textarea[name], select[name]',
  )) {
    const value = defaults.get(el.name)

    // A box's value is not what ticks it, and a file's cannot be set.
    if (/^(checkbox|radio|file|submit|image|button|reset|select-multiple)$/.test(el.type)) continue
    if ((typeof value !== 'string' && typeof value !== 'number') || value === '') continue
    // Put back from a post the server refused, or typed before the javascript.
    if (store.get(el.name) !== value) continue

    // A select is never blank. One that has the option and shows another is
    // not bound; one without it may be, with its options still to come.
    const lost =
      el instanceof HTMLSelectElement
        ? el.value !== String(value) && [...el.options].some((option) => option.value === String(value))
        : el.defaultValue === ''

    if (lost) names.add(el.name)
  }

  const key = [...names].join(', ')

  if (!key || said.has(key)) return

  said.add(key)

  console.warn(
    `[rsc-kit] defaultValues has a value for ${key} that the form does not show: only a bound field takes it. ` +
      `Spread {...field('${[...names][0]}')} on the input, with field from the render prop or useForm<typeof action>(), ` +
      'or give the input its own defaultValue.',
  )
}
