// Development only: the two ways a form goes wrong with nothing to see. None of
// it is in a production build - see where Form.tsx calls it.

import { canonicalName } from './formEncoding.js'
import { createFormStore, type FormStore } from './formStore.js'

const said = new Set<string>()

/**
 * Warn about the controls that start without their value.
 *
 * <Form> cannot reach an input another component renders, so `defaultValues`
 * fills the ones that ask for it, with field() or useField(). A plain
 * `<input name="name" />` beside it starts blank, and nothing said why.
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

const seen = new WeakSet<object>()

/**
 * Warn about a refusal nobody can see: over a field with no control on the
 * page, whose message is not on it either.
 *
 * A control in a closed section or another step is not in the document, so it
 * is not sent, the schema refuses it, and its error is in there with it. Save
 * looks like it does nothing. A field with no control of its own - "add at
 * least one item" - is fine, as long as the form says so.
 */
export function warnUnseenRefusal(form: HTMLFormElement, errors: Record<string, string[] | undefined>) {
  // Each refusal once, on the commit that shows it.
  if (seen.has(errors)) return

  seen.add(errors)

  const controls = [...form.elements].map((el) => canonicalName((el as HTMLInputElement).name ?? '')).filter(Boolean)
  const refused = Object.entries(errors).filter(([name, messages]) => name !== '' && messages?.length)
  // The field's own, one inside it, or the one it is an entry of.
  const here = ([name]: [string, unknown]) =>
    controls.some((control) => control === name || control.startsWith(`${name}.`) || name.startsWith(`${control}.`))
  // "Required" under a field that is here says nothing about one that is not.
  const theirs = new Set(refused.filter(here).flatMap(([, messages]) => messages))
  const unseen = refused
    .filter((entry) => !here(entry))
    .filter(([, messages]) => !messages!.some((message) => !theirs.has(message) && form.textContent?.includes(message)))
    .map(([name]) => name)
  const key = `refused ${unseen.join(', ')}`

  if (unseen.length === 0 || said.has(key)) return

  said.add(key)

  console.warn(
    `[rsc-kit] The form was refused over ${unseen.join(', ')}, and nothing in it says so: it has no field of that name, so none was sent. ` +
      'If it is in a closed section or another step, keep it on the page and hide it ' +
      "(Base UI's keepMounted, or the hidden attribute). Otherwise show error() for it somewhere in the form.",
  )
}
