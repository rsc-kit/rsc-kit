'use client'

import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import type { Field } from './resource.js'
import { valuesFrom } from './values.js'

/**
 * A form's controls as FormData, as the browser would post them now: a
 * checkbox that is off is not there, and a file chosen is left out - it is
 * nobody's to read but the save's.
 */
export function controlsOf(within: HTMLElement): FormData {
  const data = new FormData()

  for (const control of Array.from(within.querySelectorAll('input, select, textarea'))) {
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) || control.name === '') continue
    if (control instanceof HTMLInputElement && (control.type === 'file' || ((control.type === 'checkbox' || control.type === 'radio') && !control.checked))) continue

    data.append(control.name, control.value)
  }

  return data
}

type Store = { subscribe: (changed: () => void) => () => void; read: () => Record<string, unknown>; first: Record<string, unknown> }

const FormValuesStore = createContext<Store | null>(null)

/**
 * What a theme puts around a form's fields, for useFormValues() inside it:
 * the form, its fields, and the values it opened with - what is read before
 * the form is in the page, and on the server.
 */
export function FormValues({ form, fields, values, children }: { form: RefObject<HTMLElement | null>; fields: Field[]; values: Record<string, unknown>; children: ReactNode }) {
  const store = useMemo<Store>(() => {
    let last: { key: string; values: Record<string, unknown> } | null = null

    return {
      first: values,
      read: () => {
        const element = form.current

        if (!element) return last?.values ?? values

        const data = controlsOf(element)
        const key = JSON.stringify([...data])

        // The same object while nothing changed, so a reader renders only for a change.
        if (last?.key !== key) last = { key, values: valuesFrom({ fields }, data) }

        return last.values
      },
      subscribe: (changed) => {
        const element = form.current

        if (!element) return () => {}

        // Typed and picked, and what no event announces: a custom field's
        // hidden input set by its component, a row added or removed.
        const observer = new MutationObserver(changed)

        observer.observe(element, { subtree: true, childList: true, attributes: true, attributeFilter: ['value', 'checked'] })
        element.addEventListener('input', changed)
        element.addEventListener('change', changed)
        changed()

        return () => {
          observer.disconnect()
          element.removeEventListener('input', changed)
          element.removeEventListener('change', changed)
        }
      },
    }
    // The fields and opening values are the form's; a new form is a new store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, fields])

  return <FormValuesStore.Provider value={store}>{children}</FormValuesStore.Provider>
}

/**
 * The form's values as the visitor fills it in, for a custom field that
 * shows something worked out from the others - a total, a preview, a count.
 * Read as the save reads them: numbers as numbers, a toggle as true or
 * false, a list as an array of rows, a custom field's value parsed, and a
 * field hidden by its condition left out. Before anything is typed, and on
 * the server, it is what the form opened with.
 *
 * Only inside a press form. What it shows is the browser's; whatever must
 * be right - a price that is charged - the save works out again.
 */
export function useFormValues<Values extends Record<string, unknown> = Record<string, unknown>>(): Partial<Values> {
  const store = useContext(FormValuesStore)

  if (!store) throw new Error('[press] useFormValues() is only for a component inside a press form - a custom field')

  return useSyncExternalStore(store.subscribe, store.read, () => store.first) as Partial<Values>
}
