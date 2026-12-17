import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Field as FieldSpec, Option } from '../resource.js'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select.js'
import { useMessages } from './messages.js'

/** A select field's control, loaded by fields.tsx only for a form that has one. */
export function SelectControl({ id, field, value, invalid }: { id: string; field: FieldSpec; value: unknown; invalid: boolean }) {
  // An optional select can be left empty: its first choice is "None",
  // which arrives as "" and is left out of the values, as any empty
  // optional field is. A required one starts on its first real choice.
  const words = useMessages()
  const trigger = useRef<HTMLButtonElement>(null)
  const given = useFetched(field, trigger) ?? field.options ?? []
  const options = field.required ? given : [{ value: '', label: words.none }, ...given]
  const saved = value === null || value === undefined ? '' : String(value)
  // What is chosen now - the saved value, or the visitor's last pick - kept
  // across the remount below.
  const chosen = useRef(saved !== '' || !field.required ? saved : (options[0]?.value ?? ''))
  // Options another field offers only sometimes: when they change, the
  // select starts again on what is chosen if it is still offered. If not,
  // nothing is picked for the visitor: a required select asks "Choose one"
  // and the browser holds the submit; an optional one is "None".
  const offered = options.some((option) => option.value === chosen.current) ? chosen.current : field.required ? null : ''

  return (
    <Select
      key={options.map((option) => option.value).join('\u0000')}
      name={field.name}
      items={options}
      defaultValue={offered}
      required={field.required}
      onValueChange={(next) => {
        chosen.current = next === null || next === undefined ? '' : String(next)
        fill(trigger.current, options.find((option) => option.value === chosen.current)?.fills)
      }}
    >
      <SelectTrigger ref={trigger} id={id} aria-invalid={invalid || undefined} className="w-full">
        <SelectValue placeholder={words.chooseOne} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * A relation narrowed from the server: its rows asked again when a field it
 * follows changes. Null until then - the options it was drawn with are the
 * rows for the values the form started with. The old rows go at once, so
 * none is picked while the new ones are on their way; an answer overtaken
 * by a later change is dropped.
 */
function useFetched(field: FieldSpec, trigger: RefObject<HTMLElement | null>): Option[] | null {
  const [fetched, setFetched] = useState<Option[] | null>(null)
  const { fetchChoices: fetch, where } = field

  useEffect(() => {
    const form = trigger.current?.closest('form')

    if (!fetch || !where || !form) return

    const names = Object.values(where)
    const read = () => {
      const data = new FormData(form)

      return names.map((name) => String(data.get(name) ?? ''))
    }
    let last = read().join('\u0000')
    let asked = 0
    const check = async () => {
      const now = read()

      if (now.join('\u0000') === last) return

      last = now.join('\u0000')
      const mine = ++asked

      setFetched([])

      const answer = await fetch(now).catch(() => ({ data: [] as Option[] }))

      if (mine === asked) setFetched(answer.data ?? [])
    }

    // A select sets its hidden input a moment after the click or key that chose it.
    let frame = 0
    const soon = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => void check())
    }
    const now = () => void check()

    form.addEventListener('input', now)
    form.addEventListener('change', now)
    document.addEventListener('click', soon)
    document.addEventListener('keyup', soon)

    return () => {
      asked++
      cancelAnimationFrame(frame)
      form.removeEventListener('input', now)
      form.removeEventListener('change', now)
      document.removeEventListener('click', soon)
      document.removeEventListener('keyup', soon)
    }
  }, [fetch, where, trigger])

  return fetched
}

/**
 * A picked row's values, written into the fields it fills - as typing them
 * would, so the form's conditions and slugs read them. Each stays the
 * visitor's to change; picking again writes again. Only a pick fills: a
 * select that starts on its first row may yet lose it to a condition or a
 * unique row, and would leave behind values for a row nobody chose.
 */
function fill(from: HTMLElement | null, fills: Record<string, string> | undefined): void {
  const form = from?.closest('form')

  if (!form || !fills) return

  for (const [name, value] of Object.entries(fills)) {
    const target = form.querySelector(`[name="${CSS.escape(name)}"]`)

    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) continue

    // React's own setter, so a controlled input hears the change too.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')?.set?.call(target, value)
    target.dispatchEvent(new Event('input', { bubbles: true }))
  }
}
