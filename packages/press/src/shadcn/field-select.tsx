'use client'

import {
  lazy,
  startTransition,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { Plus } from 'lucide-react'
import { OFFERED } from '../admin/offered.js'
import type { Field as FieldSpec, OfferedChoices, Option } from '../resource.js'
import { Button } from './components/ui/button.js'
import { Select, SelectContent, SelectTrigger, SelectValue } from './components/ui/select.js'
import { SelectChoices } from './select-choices.js'
import { useMessages } from './messages.js'
import { useTold } from './hooks/use-told.js'

// The sheet and the form in it load when a + is first pressed.
const QuickCreateSheet = lazy(() =>
  import('./quick-create.js').then((module) => ({ default: module.QuickCreateSheet })),
)

// More choices than a select lists. No boundary around them, as
// for the controls in fields.tsx: what switches to one does it in a transition.
const Picker = lazy(() => import('./field-picker.js').then((module) => ({ default: module.Picker })))
const Checkboxes = lazy(() => import('./field-checkboxes.js').then((module) => ({ default: module.Checkboxes })))
const MultiplePicker = lazy(() => import('./field-picker.js').then((module) => ({ default: module.MultiplePicker })))

interface ControlProps {
  id: string
  field: FieldSpec
  value: unknown
  invalid: boolean
}

interface OfferedProps extends ControlProps {
  /** The field's options now. */
  given: Option[]
  /** Whether there are others, to ask the server for. */
  more: boolean
  /** Told each pick the visitor makes. */
  onPicked: (value: unknown) => void
  trigger: RefObject<HTMLElement | null>
}

/** A select field's control, loaded by fields.tsx only for a form that has one. */
export function SelectControl(props: ControlProps) {
  const { field } = props
  const trigger = useRef<HTMLElement>(null)
  const { options, more } = useOffered(field, trigger, props.value)
  // The visitor's last pick, for the control that takes over when a narrowed
  // relation's rows go from few to many or back.
  const held = useRef(props.value)
  const offered = {
    ...props,
    value: held.current,
    onPicked: (value: unknown) => {
      held.current = value
    },
    given: options,
    more,
    trigger,
  }

  // Every row is in sight only when they are all here: more on the server are searched for.
  if (field.type === 'checkboxes' && !more) return <CheckboxesControl {...offered} />

  // Components rather than early returns: the hooks in each would then run
  // only for that kind, and React needs the same hooks every render.
  // More rows on the server, or a fixed list too long to look down.
  if (more ? field.fetchChoices : options.length > OFFERED)
    return field.multiple ? <SearchedSeveral {...offered} /> : <SearchedOne {...offered} />

  return field.multiple ? <MultipleControl {...offered} /> : <SingleControl {...offered} />
}

/** One choice, searched. */
function SearchedOne({ id, field, value, invalid, given, more, trigger, onPicked }: OfferedProps) {
  const messages = useMessages()
  const [picked, setPicked] = useState(value === null || value === undefined ? '' : String(value))
  const [created, setCreated] = useState<Option[]>([])
  const pick = (next: string) => {
    setPicked(next)
    onPicked(next)
  }

  return (
    <Creatable
      field={field}
      trigger={trigger}
      onCreated={(option) => {
        setCreated((before) => [...before, option])
        pick(option.value)
      }}
    >
      <Picker
        id={id}
        name={field.name}
        options={created.length > 0 ? [...created, ...given] : given}
        {...(more && field.fetchChoices ? { fetchChoices: field.fetchChoices } : {})}
        followed={() => followedBy(field, trigger.current?.closest('form'))}
        required={field.required}
        invalid={invalid}
        {...(field.placeholder ? { placeholder: field.placeholder } : {})}
        messages={messages}
        control={trigger}
        value={picked}
        onPick={(option) => pick(option?.value ?? '')}
      />
    </Creatable>
  )
}

/** Several choices, searched. */
function SearchedSeveral({ id, field, value, invalid, given, more, trigger, onPicked }: OfferedProps) {
  const messages = useMessages()
  const [picked, setPicked] = useState(Array.isArray(value) ? value.map(String) : [])
  const [created, setCreated] = useState<Option[]>([])
  const pick = (next: string[]) => {
    setPicked(next)
    onPicked(next)
  }

  return (
    <Creatable
      field={field}
      trigger={trigger}
      onCreated={(option) => {
        setCreated((before) => [...before, option])
        pick([...picked, option.value])
      }}
    >
      <MultiplePicker
        id={id}
        name={field.name}
        options={created.length > 0 ? [...created, ...given] : given}
        {...(more && field.fetchChoices ? { fetchChoices: field.fetchChoices } : {})}
        followed={() => followedBy(field, trigger.current?.closest('form'))}
        required={field.required}
        invalid={invalid}
        {...(field.placeholder ? { placeholder: field.placeholder } : {})}
        messages={messages}
        control={trigger}
        value={picked}
        onPick={(options) => pick(options.map((option) => option.value))}
      />
    </Creatable>
  )
}

/** What a narrowed relation's followed fields hold in the form, in `where`'s order. */
function followedBy(field: FieldSpec, form: HTMLFormElement | null | undefined): string[] {
  const names = Object.values(field.where ?? {})

  if (!form || names.length === 0) return []

  const data = new FormData(form)

  return names.map((name) => String(data.get(name) ?? ''))
}

/** A select of one. */
function SingleControl({ id, field, value, invalid, given: offeredNow, trigger, onPicked }: OfferedProps) {
  // An optional select can be left empty: its first choice is "None",
  // which arrives as "" and is left out of the values, as any empty
  // optional field is. A required one with nothing saved and no default asks
  // "Choose one": the first choice, saved unread, would be the wrong customer.
  const words = useMessages()
  const [created, setCreated] = useState<Option[]>([])
  const given = [...offeredNow, ...created]
  const options = field.required ? given : [{ value: '', label: words.none }, ...given]
  const saved = value === null || value === undefined ? '' : String(value)
  // What is chosen now - the saved value, or the visitor's last pick - kept
  // across the remount below.
  const chosen = useRef(saved)
  // Options another field offers only sometimes: when they change, the
  // select starts again on what is chosen if it is still offered. If not,
  // nothing is picked for the visitor: a required select asks "Choose one"
  // and the browser holds the submit; an optional one is "None".
  const offered = options.some((option) => option.value === chosen.current)
    ? chosen.current
    : field.required
      ? null
      : ''
  const shape = options.map((option) => option.value).join('\u0000')
  // What it starts on is read once each time it is made: a default is not to change after.
  const start = useMemo(() => offered, [shape])
  const hidden = useRef<HTMLInputElement>(null)
  const [told, setTold] = useState(chosen.current)
  const pick = (value: string) => {
    chosen.current = value
    onPicked(value)
    setTold(value)
  }
  const picks = (option: Option) => {
    pick(option.value)
    setCreated((before) => [...before, option])
  }

  useTold(hidden, told)

  return (
    <Creatable field={field} trigger={trigger} onCreated={picks}>
      <Select
        key={shape}
        inputRef={hidden}
        name={field.name}
        items={options}
        defaultValue={start}
        required={field.required}
        onValueChange={(next) => pick(next === null || next === undefined ? '' : String(next))}
      >
        <SelectTrigger
          ref={trigger as RefObject<HTMLButtonElement | null>}
          id={id}
          aria-invalid={invalid || undefined}
          className="w-full"
        >
          <SelectValue placeholder={field.placeholder ?? words.chooseOne} />
        </SelectTrigger>
        <SelectContent>
          <SelectChoices options={options} />
        </SelectContent>
      </Select>
    </Creatable>
  )
}

/**
 * A select of several: each pick posted under the field's name, so the save
 * reads them as an array; nothing picked posts nothing, an empty array. The
 * trigger lists what is picked. Picks the options no longer offer are let go,
 * as a single select's are.
 */
function MultipleControl({ id, field, value, invalid, given: offeredNow, trigger, onPicked }: OfferedProps) {
  const words = useMessages()
  const [created, setCreated] = useState<Option[]>([])
  const options = [...offeredNow, ...created]
  const saved = Array.isArray(value) ? value.map(String) : []
  const chosen = useRef(saved)
  const offered = chosen.current.filter((pick) => options.some((option) => option.value === pick))
  const labelOf = (pick: string) => options.find((option) => option.value === pick)?.label ?? pick
  const shape = options.map((option) => option.value).join('\u0000')
  // What it starts on is read once each time it is made: a default is not to change after.
  const start = useMemo(() => offered, [shape])
  const picks = (option: Option) => {
    chosen.current = [...chosen.current, option.value]
    onPicked(chosen.current)
    setCreated((before) => [...before, option])
  }

  return (
    <Creatable field={field} trigger={trigger} onCreated={picks}>
      <Select
        key={shape}
        multiple
        name={field.name}
        items={options}
        defaultValue={start}
        required={field.required}
        onValueChange={(next) => {
          chosen.current = Array.isArray(next) ? next.map(String) : []
          onPicked(chosen.current)
        }}
      >
        <SelectTrigger
          ref={trigger as RefObject<HTMLButtonElement | null>}
          id={id}
          aria-invalid={invalid || undefined}
          className="w-full"
        >
          <SelectValue placeholder={field.placeholder ?? words.chooseSome}>
            {(picked: string[]) =>
              picked.length === 0 ? (field.placeholder ?? words.chooseSome) : picked.map(labelOf).join(', ')
            }
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectChoices options={options} />
        </SelectContent>
      </Select>
    </Creatable>
  )
}

/** Several, every choice in sight. Picks the options no longer offer are let go, as a select's are. */
function CheckboxesControl({ id, field, value, invalid, given, trigger, onPicked }: OfferedProps) {
  const [created, setCreated] = useState<Option[]>([])
  const options = [...given, ...created]
  const chosen = useRef(Array.isArray(value) ? value.map(String) : [])
  const offered = chosen.current.filter((pick) => options.some((option) => option.value === pick))
  const pick = (values: string[]) => {
    chosen.current = values
    onPicked(values)
  }

  return (
    <Creatable
      field={field}
      trigger={trigger}
      onCreated={(option) => {
        pick([...offered, option.value])
        setCreated((before) => [...before, option])
      }}
    >
      <Checkboxes
        key={options.map((option) => option.value).join('\u0000')}
        id={id}
        name={field.name}
        options={options}
        value={offered}
        required={field.required}
        invalid={invalid}
        control={trigger}
        onPick={pick}
      />
    </Creatable>
  )
}

/**
 * A relation's select with a + beside it, for a resource created in a sheet:
 * the record the sheet saves becomes an option, picked. A narrowed one's
 * sheet starts on what the form has picked for the fields it follows - a new
 * city in the country already chosen. The + is drawn once the page can open
 * a sheet; until then, and without JavaScript, the select is all there is.
 */
function Creatable({
  field,
  trigger,
  onCreated,
  children,
}: {
  field: FieldSpec
  trigger: RefObject<HTMLElement | null>
  onCreated: (option: Option) => void
  children: ReactNode
}) {
  const [ready, setReady] = useState(false)
  // Loaded on the first press, and kept so it can close as it opened.
  const [used, setUsed] = useState(false)
  const [open, setOpen] = useState(false)
  const [values, setValues] = useState<Record<string, unknown>>({})

  useEffect(() => setReady(true), [])

  if (!field.quick) return children

  const opens = () => {
    const form = trigger.current?.closest('form')
    const data = form ? new FormData(form) : null

    setValues(
      Object.fromEntries([
        ...Object.entries(field.only ?? {}),
        ...Object.entries(field.where ?? {}).flatMap(([column, name]) =>
          data?.get(name) ? [[column, data.get(name)]] : [],
        ),
      ]),
    )
    setUsed(true)
    setOpen(true)
  }

  return (
    <div className="flex w-full items-center gap-2">
      <div className="min-w-0 flex-1">{children}</div>
      {ready && (
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={field.quick.title}
          title={field.quick.title}
          onClick={opens}
        >
          <Plus />
        </Button>
      )}
      {used && (
        <Suspense fallback={null}>
          <QuickCreateSheet
            quick={field.quick}
            open={open}
            onOpenChange={setOpen}
            values={values}
            onCreated={(result) => {
              const option = optionIn(result)

              if (option) onCreated(option)
            }}
          />
        </Suspense>
      )}
    </div>
  )
}

/** The option a sheet's save answered: { data: { value, label } }. */
function optionIn(result: unknown): Option | null {
  const data = (result as { data?: { value?: unknown; label?: unknown } } | null)?.data

  return typeof data?.value === 'string' && data.value !== ''
    ? { value: data.value, label: String(data.label ?? data.value) }
    : null
}

/**
 * What a select offers, and whether there is more to search. A relation
 * narrowed from the server has its rows asked again when a field it follows
 * changes; until then it is the options it was drawn with, the rows for the
 * values the form started with. The old rows go at once, so none is picked
 * while the new ones are on their way; an answer overtaken by a later change
 * is dropped.
 */
function useOffered(field: FieldSpec, trigger: RefObject<HTMLElement | null>, value: unknown): OfferedChoices {
  const [fetched, setFetched] = useState<OfferedChoices | null>(null)
  const { fetchChoices: fetch, where, ofRow } = field
  const start = useRef(value)

  // An action's relation whose rows depend on the row its sheet is about: asked once, as it opens.
  useEffect(() => {
    if (!fetch || !ofRow) return

    let gone = false
    const held = [start.current].flat().filter((one) => one !== undefined && one !== null && one !== '')

    void fetch({ q: '', values: [], picked: held.map(String) })
      .catch(() => null)
      .then((answer) => {
        if (!gone && answer?.data) startTransition(() => setFetched(answer.data!))
      })

    return () => {
      gone = true
    }
  }, [fetch, ofRow])

  useEffect(() => {
    const form = trigger.current?.closest('form')

    if (!fetch || !where || !form) return

    const read = () => followedBy(field, form)
    let last = read().join('\u0000')
    let asked = 0
    const check = async () => {
      const now = read()

      if (now.join('\u0000') === last) return

      last = now.join('\u0000')
      const mine = ++asked

      setFetched({ options: [], more: false })

      const answer = await fetch({ q: '', values: now, picked: [] }).catch(() => null)

      // In a transition: more rows than a select holds load the control that searches them.
      if (mine === asked) startTransition(() => setFetched(answer?.data ?? { options: [], more: false }))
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

  return fetched ?? { options: field.options ?? [], more: field.more ?? false }
}
