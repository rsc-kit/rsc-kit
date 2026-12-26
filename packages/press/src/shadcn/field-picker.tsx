import { useEffect, useRef, useState, type RefObject } from 'react'
import type { FetchChoices, Option } from '../resource.js'
import { format } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxStatus,
} from './components/ui/combobox.js'

/** How long after the last key a search is sent. */
const PAUSE = 250

interface Searched {
  id?: string
  name?: string
  label?: string
  /** The rows offered before a search. */
  options: Option[]
  fetchChoices: FetchChoices
  /** What the fields a narrowed relation follows hold now. */
  followed?: () => string[]
  required?: boolean
  invalid?: boolean
  placeholder?: string
  className?: string
  messages: Messages
  /** The control's element, for whoever looks for the form it is in. */
  control?: RefObject<HTMLElement | null>
}

/**
 * A relation to a resource with more rows than a select holds: a field that
 * searches them on the server as the visitor types. Closed, it shows what is
 * picked; opened, the first rows, until something is typed.
 */
export function Picker({
  value,
  onPick,
  ...props
}: Searched & { value: string; onPick: (option: Option | null) => void }) {
  const { id, name, label, required = false, invalid, placeholder, className, messages, control } = props
  const { items, status, search, known } = useSearch(props, value === '' ? [] : [value])
  const hidden = useRef<HTMLInputElement>(null)

  useTold(hidden, value)

  return (
    <Combobox
      items={items}
      filter={null}
      value={value === '' ? null : (known.get(value) ?? null)}
      onValueChange={(next: Option | null) => onPick(next)}
      onInputValueChange={(typed, { reason }) => search(reason === 'input-change' ? typed : '')}
      isItemEqualToValue={(one: Option, other: Option) => one.value === other.value}
      required={required}
      inputRef={hidden}
      {...(name === undefined ? {} : { name })}
    >
      <ComboboxInput
        ref={control as RefObject<HTMLInputElement | null> | undefined}
        id={id}
        aria-label={label}
        aria-invalid={invalid || undefined}
        placeholder={placeholder ?? messages.chooseOne}
        className={className ?? 'w-full'}
        openLabel={messages.showChoices}
        clearLabel={required ? undefined : messages.clearChoice}
      />
      <Found status={status} />
    </Combobox>
  )
}

/** The same for a relation of several: each pick a chip, posted under the field's name. */
export function MultiplePicker({
  value,
  onPick,
  ...props
}: Searched & { value: string[]; onPick: (options: Option[]) => void }) {
  const { id, name, required = false, invalid, placeholder, messages, control } = props
  const { items, status, search, known } = useSearch(props, value)
  const chips = useRef<HTMLDivElement>(null)

  useTold(chips, value.join('\u0000'))

  return (
    <Combobox
      multiple
      items={items}
      filter={null}
      value={value.flatMap((pick) => known.get(pick) ?? [])}
      onValueChange={(next: Option[]) => onPick(next)}
      onInputValueChange={(typed, { reason }) => search(reason === 'input-change' ? typed : '')}
      isItemEqualToValue={(one: Option, other: Option) => one.value === other.value}
      required={required}
      {...(name === undefined ? {} : { name })}
    >
      <ComboboxChips ref={chips}>
        {value.flatMap((pick) => {
          const option = known.get(pick)

          return option
            ? [
                <ComboboxChip key={pick} removeLabel={format(messages.removeChoice, { label: option.label })}>
                  {option.label}
                </ComboboxChip>,
              ]
            : []
        })}
        <ComboboxChipsInput
          ref={control as RefObject<HTMLInputElement | null> | undefined}
          id={id}
          aria-invalid={invalid || undefined}
          placeholder={value.length === 0 ? (placeholder ?? messages.chooseSome) : undefined}
        />
      </ComboboxChips>
      <Found status={status} anchor={chips} />
    </Combobox>
  )
}

function Found({ status, anchor }: { status: string; anchor?: RefObject<HTMLDivElement | null> }) {
  return (
    <ComboboxContent anchor={anchor}>
      <ComboboxList>
        {(option: Option) => (
          <ComboboxItem key={option.value} value={option}>
            {option.label}
          </ComboboxItem>
        )}
      </ComboboxList>
      <ComboboxStatus>{status}</ComboboxStatus>
    </ComboboxContent>
  )
}

/**
 * The rows for what is typed, asked a moment after the last key. An answer
 * overtaken by a later search is dropped, and the rows before it stay until
 * the next arrive. Every option seen is remembered by its value: the control
 * holds a value, and what it is called was in some earlier answer.
 */
function useSearch({ options, fetchChoices, followed, messages }: Searched, held: string[]) {
  const [found, setFound] = useState<{ options: Option[]; more: boolean } | null>(null)
  const [state, setState] = useState<'idle' | 'searching' | 'failed'>('idle')
  const [known] = useState(() => new Map<string, Option>())
  const [, named] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const asked = useRef(0)
  const remember = (all: Option[]) => all.forEach((option) => known.set(option.value, option))
  const values = () => followed?.() ?? []

  remember(options)

  useEffect(() => () => clearTimeout(timer.current), [])

  // A value no answer has named: what a sheet was opened with, say.
  const unnamed = held.filter((value) => !known.has(value)).join('\u0000')

  useEffect(() => {
    if (unnamed === '') return

    let current = true

    void fetchChoices({ q: '', values: values(), picked: unnamed.split('\u0000') })
      .then((answer) => {
        if (!current || !answer.data) return

        remember(answer.data.options)
        named((count) => count + 1)
      })
      .catch(() => {})

    return () => {
      current = false
    }
  }, [unnamed, fetchChoices])

  const search = (typed: string) => {
    const q = typed.trim()
    const mine = ++asked.current

    clearTimeout(timer.current)

    if (q === '') {
      setFound(null)
      setState('idle')

      return
    }

    setState('searching')
    timer.current = setTimeout(async () => {
      const answer = await fetchChoices({ q, values: values(), picked: [] }).catch(() => null)

      if (mine !== asked.current) return
      if (!answer?.data) return setState('failed')

      remember(answer.data.options)
      setFound(answer.data)
      setState('idle')
    }, PAUSE)
  }

  const items = found?.options ?? options
  const status =
    state === 'searching'
      ? messages.searching
      : state === 'failed'
        ? messages.searchFailed
        : items.length === 0
          ? messages.noChoices
          : (found?.more ?? true)
            ? messages.moreChoices
            : ''

  return { items, status, search, known }
}

/**
 * Tells the form the value changed. What is around the control - conditions,
 * a narrowed relation, unsaved changes - listens for input events, and the
 * hidden input is written to by React, which sends none.
 */
function useTold(element: RefObject<HTMLElement | null>, value: string) {
  const told = useRef(value)

  useEffect(() => {
    if (told.current === value) return

    told.current = value
    element.current?.dispatchEvent(new Event('input', { bubbles: true }))
  }, [element, value])
}
