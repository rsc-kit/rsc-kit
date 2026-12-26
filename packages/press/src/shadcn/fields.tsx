'use client'

import { createContext, lazy, useContext, useEffect, useRef, useState } from 'react'
import type { ComponentProps, RefObject } from 'react'
import { cn } from 'cn'
import { holds, resolved, slugify } from '../conditions.js'
import type { Read } from '../conditions.js'
import { currencyFrom } from '../money.js'
import type { Field as FieldSpec } from '../resource.js'
import { dayOf, localOf, timeOf } from '../dates.js'
import { sizeOf } from '../uploads.js'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from './components/ui/field.js'
import { Input } from './components/ui/input.js'
import { InputGroup, InputGroupAddon, inputGroupControlClassName } from './components/ui/input-group.js'
import { useHeading } from './sole.js'
import { Textarea } from './components/ui/textarea.js'

// The controls that bring a component library of their own - a select's
// popup, a switch, the blocks' menu, a file's preview - load when a form has
// a field that draws one, so a contact form of text boxes ships none of them.
// None has a Suspense boundary of its own: on the server each resolves inside
// the render, so the HTML is whole for a browser with no JavaScript, and a
// navigation waits for them in its transition rather than showing a fallback.
const SelectControl = lazy(() => import('./field-select.js').then((module) => ({ default: module.SelectControl })))
const SwitchControl = lazy(() => import('./field-switch.js').then((module) => ({ default: module.SwitchControl })))
const NumberControl = lazy(() => import('./field-number.js').then((module) => ({ default: module.NumberControl })))
const ColorControl = lazy(() => import('./field-color.js').then((module) => ({ default: module.ColorControl })))
const MoneyControl = lazy(() => import('./field-money.js').then((module) => ({ default: module.MoneyControl })))
const BlocksField = lazy(() => import('./field-blocks.js').then((module) => ({ default: module.BlocksField })))
const FileControl = lazy(() => import('./field-file.js').then((module) => ({ default: module.FileControl })))
const SecretControl = lazy(() => import('./field-secret.js').then((module) => ({ default: module.SecretControl })))
const LinesField = lazy(() => import('./field-lines.js').then((module) => ({ default: module.LinesField })))
const PairsField = lazy(() => import('./field-pairs.js').then((module) => ({ default: module.PairsField })))
const CustomField = lazy(() => import('./field-custom.js').then((module) => ({ default: module.CustomField })))

/**
 * Each field as its shadcn control, labelled, with its message under it: the
 * browser's while the value is still wrong, else the server's. Shared by the
 * panel's forms and the public ones, so a field looks and checks the same in
 * both.
 */
/**
 * What each control's id starts with. Every form gives its own: a sheet's is
 * beside the page's form, and the page just left stays in the document, hidden,
 * with fields of the same names. A label is for the first element with its id.
 */
export const FieldIds = createContext('field-')

/** The controls too wide to share a row. */
const WIDE: ReadonlySet<FieldSpec['type']> = new Set([
  'textarea',
  'blocks',
  'list',
  'file',
  'image',
  'custom',
  'keyvalue',
  'lines',
  'checkboxes',
])

/** Which fields their conditions hide, disable and require now, by name. */
export interface FieldStates {
  hidden: ReadonlySet<string>
  disabled: ReadonlySet<string>
  required: ReadonlySet<string>
  /** Each field's options not offered now, by value. */
  withheld: ReadonlyMap<string, ReadonlySet<string>>
}

export function FieldList({ fields, ...rest }: FieldListProps) {
  const runs: FieldSpec[][] = []

  // An object's fields together under its name, wherever a section put them.
  for (const field of fields) {
    const run = runs[runs.length - 1]

    if (run && run[0]!.group && run[0]!.group.name === field.group?.name) run.push(field)
    else runs.push([field])
  }

  return runs.map((run) => {
    const { group } = run[0]!

    if (!group) return <DrawnField key={run[0]!.name.slice(rest.base?.length ?? 0)} field={run[0]!} {...rest} />

    return <Group key={`${group.name}:${run[0]!.name}`} group={group} fields={run} {...rest} />
  })
}

/** Whether a condition hides every one of these fields now: what is drawn around them has nothing to show. */
export const allHidden = (fields: FieldSpec[], states: Pick<FieldStates, 'hidden'> | undefined): boolean =>
  fields.every((field) => states?.hidden.has(field.name) ?? false)

/** An object's fields under its label; out of sight while every one of them is hidden. */
function Group({ group, fields, columns, ...rest }: FieldListProps & { group: NonNullable<FieldSpec['group']> }) {
  const heading = useHeading(group.name)
  const refused = rest.error(group.name)
  const hidden = allHidden(fields, rest.states)

  return (
    <FieldSet className={hidden ? 'hidden' : columns === 2 ? 'sm:col-span-2' : undefined}>
      <FieldLegend variant="label" className={cn('mb-3', heading)}>
        {group.label}
      </FieldLegend>
      {group.description && <FieldDescription>{group.description}</FieldDescription>}
      <FieldGroup className={columns === 2 ? 'grid gap-x-4 sm:grid-cols-2' : undefined}>
        {fields.map((field) => (
          <DrawnField key={field.name} field={field} {...rest} {...(columns ? { columns } : {})} />
        ))}
      </FieldGroup>
      {refused && <FieldError>{refused}</FieldError>}
    </FieldSet>
  )
}

interface FieldListProps {
  fields: FieldSpec[]
  values: Record<string, unknown>
  error: (name: string) => string | undefined
  /** What the fields' conditions say now, from useConditions. */
  states?: FieldStates
  /** Laid out two to a row: a textarea, blocks or file field still takes the whole row. */
  columns?: 1 | 2
  /** What the names start with inside a block: `content.2.`. It changes as the block moves, and the controls must not be made again for that, so it is left out of their keys. */
  base?: string
}

/** One field, as its conditions leave it now. */
function DrawnField({ field, values, error, states, columns }: Omit<FieldListProps, 'fields'> & { field: FieldSpec }) {
  const ids = useContext(FieldIds)
  const required = field.required || (states?.required.has(field.name) ?? false)
  const withheld = states?.withheld.get(field.name)
  const options =
    withheld && field.options ? field.options.filter((option) => !withheld.has(option.value)) : field.options
  const drawn = fieldOf(
    required === field.required && options === field.options
      ? field
      : { ...field, required, ...(options ? { options } : {}) },
    values,
    error,
    ids,
    columns,
  )
  const control = columns === 2 && WIDE.has(field.type) ? <div className="sm:col-span-2">{drawn}</div> : drawn

  if (!field.visible && !field.disabled) return control

  // Disabled, a field's controls are neither sent nor checked by the
  // browser - hidden as well, or shown greyed out. A fieldset disables only
  // native controls, and a switch or a select is a span: inert keeps every
  // control in it from being clicked or focused.
  const hidden = states?.hidden.has(field.name) ?? false
  const off = hidden || (states?.disabled.has(field.name) ?? false)
  const look = hidden ? 'hidden' : off ? 'contents *:opacity-50' : 'contents'

  return (
    <fieldset disabled={off} inert={off} hidden={hidden} className={look}>
      {control}
    </fieldset>
  )
}

/**
 * What a save refused about fields that are out of sight, each under its
 * label: a hidden field has nowhere to show it, and the form would then do
 * nothing when Save is pressed and never say why.
 */
export function Unseen({ fields, states, error }: Pick<FieldListProps, 'fields' | 'states' | 'error'>) {
  const refused = fields.filter((field) => states?.hidden.has(field.name) && error(field.name))

  return refused.length === 0 ? null : (
    <div role="alert" className="flex flex-col gap-1 text-sm text-destructive">
      {refused.map((field) => (
        <p key={field.name}>
          {field.label}: {error(field.name)}
        </p>
      ))}
    </div>
  )
}

/** What the fields' conditions say, read with `read`. */
function statesOf(fields: FieldSpec[], raw: Read): FieldStates {
  // A field that is off reads as empty to the others, as on the server.
  const { read } = resolved(fields, raw)
  const names = (keep: (field: FieldSpec) => boolean) => new Set(fields.filter(keep).map((field) => field.name))

  return {
    hidden: names((field) => field.visible !== undefined && !holds(field.visible, read)),
    disabled: names((field) => field.disabled !== undefined && holds(field.disabled, read)),
    required: names((field) => field.requiredWhen !== undefined && holds(field.requiredWhen, read)),
    withheld: new Map(
      fields.flatMap((field) => {
        const off = (field.options ?? [])
          .filter((option) => option.visible !== undefined && !holds(option.visible, read))
          .map((option) => option.value)

        return off.length > 0 ? [[field.name, new Set(off)] as const] : []
      }),
    ),
  }
}

/**
 * What each control holds, disabled or not. FormData leaves a disabled one
 * out, and a field the conditions just turned off would then read as empty
 * before they had decided whether it comes back on.
 */
export function controlsOf(within: HTMLElement): FormData {
  const data = new FormData()

  for (const control of Array.from(within.querySelectorAll('input, select, textarea'))) {
    if (
      !(
        control instanceof HTMLInputElement ||
        control instanceof HTMLSelectElement ||
        control instanceof HTMLTextAreaElement
      ) ||
      control.name === ''
    )
      continue
    if (
      control instanceof HTMLInputElement &&
      (control.type === 'file' || ((control.type === 'checkbox' || control.type === 'radio') && !control.checked))
    )
      continue

    data.append(control.name, control.value)
  }

  return data
}

const same = (one: ReadonlySet<string>, other: ReadonlySet<string>) =>
  one.size === other.size && [...one].every((name) => other.has(name))
const sameStates = (one: FieldStates, other: FieldStates) =>
  same(one.hidden, other.hidden) &&
  same(one.disabled, other.disabled) &&
  same(one.required, other.required) &&
  one.withheld.size === other.withheld.size &&
  [...one.withheld].every(([name, values]) => other.withheld.has(name) && same(values, other.withheld.get(name)!))

/**
 * The fields' conditions and slugs, applied while the visitor types: which
 * fields are hidden, disabled and required now, read from the form's own
 * controls - the form stays uncontrolled, so nothing typed is lost to a
 * render. A slug follows its source until it is edited by hand. The server
 * applies all of it again.
 */
export function useConditions(
  form: RefObject<HTMLElement | null>,
  fields: FieldSpec[],
  values: Record<string, unknown>,
): FieldStates {
  const initial: Read = (name) => {
    const value = values[name]

    return typeof value === 'boolean' ? value : value === undefined || value === null ? '' : String(value)
  }
  const [states, setStates] = useState<FieldStates>(() => statesOf(fields, initial))
  const again = useRef<() => void>(undefined)

  // A select whose option was just taken away starts again on another, with
  // no event of its own: read once more after the states change, until they
  // stop changing.
  useEffect(() => again.current?.(), [states])

  useEffect(() => {
    const element = form.current
    const conditional = fields.filter(
      (field) =>
        field.visible || field.disabled || field.requiredWhen || field.options?.some((option) => option.visible),
    )
    const derived = fields.filter((field) => field.from)

    if (!element || (conditional.length === 0 && derived.length === 0)) return

    const types = new Map(fields.map((field) => [field.name, field.type]))
    // What each slug was last made as: it follows while it still says that.
    const last = new Map(derived.map((field) => [field.name, slugify(String(initial(field.from!.field)))]))

    const reader = (): Read => {
      const data = controlsOf(element)

      return (name) => (types.get(name) === 'toggle' ? data.has(name) : String(data.get(name) ?? ''))
    }
    const decide = (read: Read) => {
      const now = statesOf(fields, read)

      setStates((before) => (sameStates(before, now) ? before : now))
    }
    const update = () => {
      const read = reader()

      for (const field of derived) {
        const target = element.querySelector(`[name="${CSS.escape(field.name)}"]`)
        const made = slugify(String(read(field.from!.field)))

        if (target instanceof HTMLInputElement && (target.value === '' || target.value === last.get(field.name)))
          target.value = made

        last.set(field.name, made)
      }

      decide(read)
    }

    // Read from the controls at once, not only on the next keystroke: the
    // fields change when a block moves - content.0.href becomes content.1.href
    // - and the states decided under the old names would match nothing.
    decide(reader())
    again.current = update

    // A select sets its hidden input after the click or key that chose it,
    // with no event of its own, from a list drawn outside the form - so
    // clicks and keys anywhere are read a frame later.
    // A frame still pending when the fields change is dropped: it would
    // decide under the names they had before the block moved.
    let frame = 0
    const soon = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    }
    const typed = [
      ['input', update],
      ['change', update],
    ] as const
    const chosen = [
      ['click', soon],
      ['keyup', soon],
    ] as const

    for (const [name, listener] of typed) element.addEventListener(name, listener)
    for (const [name, listener] of chosen) document.addEventListener(name, listener)

    return () => {
      cancelAnimationFrame(frame)
      for (const [name, listener] of typed) element.removeEventListener(name, listener)
      for (const [name, listener] of chosen) document.removeEventListener(name, listener)
    }
  }, [form, fields])

  return states
}

function fieldOf(
  field: FieldSpec,
  values: Record<string, unknown>,
  error: (name: string) => string | undefined,
  ids: string,
  columns?: 1 | 2,
) {
  const id = `${ids}${field.name}`
  const invalid = !!error(field.name)
  const from = currencyFrom(field.currency)

  if (field.type === 'blocks' || field.type === 'list') {
    return <BlocksField field={field} value={values[field.name]} around={values} error={error} columns={columns} />
  }

  if (field.type === 'keyvalue') {
    return <PairsField field={field} value={values[field.name]} error={error(field.name)} />
  }

  if (field.type === 'lines') {
    return <LinesField field={field} value={values[field.name]} error={error(field.name)} />
  }

  if (field.type === 'custom') {
    return <CustomField id={id} field={field} value={values[field.name]} error={error(field.name)} />
  }

  if (field.type === 'toggle') {
    return (
      <Field orientation="horizontal" data-invalid={invalid || undefined}>
        <FieldContent>
          <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
          {field.description && <FieldDescription>{field.description}</FieldDescription>}
          {invalid && <FieldError>{error(field.name)}</FieldError>}
        </FieldContent>
        <SwitchControl id={id} name={field.name} defaultChecked={Boolean(values[field.name])} invalid={invalid} />
      </Field>
    )
  }

  // One box each, so the field's own label names them all and is no box's.
  if (field.type === 'checkboxes') {
    return (
      <FieldSet className="gap-2" data-invalid={invalid || undefined}>
        <FieldLegend variant="label" className="flex gap-2">
          {field.label}
          {field.required && <span className="text-destructive">*</span>}
        </FieldLegend>
        {field.description && <FieldDescription>{field.description}</FieldDescription>}
        <Control id={id} field={field} value={values[field.name]} invalid={invalid} />
        {invalid && <FieldError>{error(field.name)}</FieldError>}
      </FieldSet>
    )
  }

  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={id}>
        {field.label}
        {field.required && <span className="text-destructive">*</span>}
      </FieldLabel>
      {field.type === 'file' || field.type === 'image' ? (
        <FileControl
          key={String(values[field.name] ?? '')}
          id={id}
          field={field}
          value={values[field.name]}
          invalid={invalid}
        />
      ) : field.type === 'secret' ? (
        // Not handed the value: a secret's control is drawn from the field alone.
        <SecretControl id={id} field={field} invalid={invalid} />
      ) : field.type === 'money' ? (
        <MoneyControl
          id={id}
          field={field}
          value={values[field.name]}
          currency={from === null ? field.currency : values[from]}
          invalid={invalid}
        />
      ) : (
        <Control id={id} field={field} value={values[field.name]} invalid={invalid} />
      )}
      {(field.description ?? limitOf(field)) && (
        <FieldDescription>{field.description ?? limitOf(field)}</FieldDescription>
      )}
      {invalid && <FieldError>{error(field.name)}</FieldError>}
    </Field>
  )
}

/** What the browser says of a control, or what the field does of its pattern. */
const refusalOf = ({ validity, validationMessage, dataset }: Control) =>
  (validity.patternMismatch && dataset.patternMessage) || validationMessage

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

const isControl = (target: EventTarget | null): target is Control =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement

/**
 * The browser's own validation, shown the shadcn way. A submit fires
 * 'invalid' at each control that fails its constraints; that is cancelled -
 * no bubble - and its validationMessage, in the visitor's language, is kept
 * under its name. Fixing the value clears it. 'invalid' does not bubble, so
 * the form listens in the capture phase.
 */
export function useBrowserErrors(form: React.RefObject<HTMLFormElement | null>): Record<string, string> {
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    const element = form.current

    if (!element) return

    let focusing = false

    const onInvalid = (event: Event) => {
      if (!isControl(event.target) || !event.target.name) return

      const { name } = event.target
      const refusal = refusalOf(event.target)

      event.preventDefault()
      setErrors((current) => (current[name] === refusal ? current : { ...current, [name]: refusal }))

      // Cancelling the bubble also cancels the browser's focus on the first
      // wrong field. Every control's 'invalid' fires before the next task, so
      // give focus back once, to the first one, after they all have. The
      // first that fired, not the first :invalid in the form: a step's Next
      // checks its own fields, and a later step's empty one is not wrong yet.
      if (!focusing) {
        focusing = true
        const first: Control = event.target
        setTimeout(() => {
          focusing = false
          const section = first.closest('details')

          // A collapsed section's control cannot take focus until it is open.
          if (section) section.open = true
          first.focus()
        })
      }
    }

    const onEdit = (event: Event) => {
      if (!isControl(event.target) || !event.target.name) return

      const { name, validity } = event.target
      const refusal = refusalOf(event.target)

      setErrors((current) => {
        if (!(name in current)) return current
        if (!validity.valid) return { ...current, [name]: refusal }

        const { [name]: _, ...rest } = current

        return rest
      })
    }

    element.addEventListener('invalid', onInvalid, true)
    element.addEventListener('input', onEdit)
    element.addEventListener('change', onEdit)

    return () => {
      element.removeEventListener('invalid', onInvalid, true)
      element.removeEventListener('input', onEdit)
      element.removeEventListener('change', onEdit)
    }
  }, [form])

  return errors
}

function Control({ id, field, value, invalid }: { id: string; field: FieldSpec; value: unknown; invalid: boolean }) {
  const shared = {
    id,
    name: field.name,
    required: field.required,
    'aria-invalid': invalid || undefined,
  }
  const pattern = { pattern: field.pattern, 'data-pattern-message': field.patternMessage }
  const typed = { minLength: field.minLength, maxLength: field.maxLength, placeholder: field.placeholder }

  switch (field.type) {
    case 'textarea':
      return <Textarea {...shared} {...typed} rows={4} defaultValue={String(value ?? '')} />
    case 'select':
    case 'checkboxes':
      return <SelectControl id={id} field={field} value={value} invalid={invalid} />
    case 'color':
      return <ColorControl id={id} field={field} value={value} invalid={invalid} />
    case 'number':
      return <NumberControl id={id} field={field} value={value} invalid={invalid} />
    case 'email':
      return <Affixed field={field} {...shared} {...typed} type="email" defaultValue={String(value ?? '')} />
    case 'tel':
      return <Affixed field={field} {...shared} {...typed} type="tel" {...pattern} defaultValue={String(value ?? '')} />
    case 'date':
      return <Input {...shared} type="date" defaultValue={dayOf(value, field.zone)} />
    case 'datetime':
      // In the field's zone, both ways: the server that reads it back cannot know the visitor's.
      return <Input {...shared} type="datetime-local" defaultValue={localOf(value, field.zone)} />
    case 'time':
      return <Input {...shared} type="time" defaultValue={timeOf(value)} />
    default:
      return <Affixed field={field} {...shared} {...typed} {...pattern} defaultValue={String(value ?? '')} />
  }
}

/** An input, with the field's prefix and suffix inside its border where it has them. */
function Affixed({
  field: { prefix, suffix },
  id,
  ...props
}: { field: FieldSpec; id: string } & ComponentProps<'input'>) {
  if (prefix === undefined && suffix === undefined) return <Input id={id} {...props} />

  const before = prefix === undefined ? undefined : `${id}-prefix`
  const after = suffix === undefined ? undefined : `${id}-suffix`

  return (
    <InputGroup>
      {before && <InputGroupAddon id={before}>{prefix}</InputGroupAddon>}
      <Input
        id={id}
        {...props}
        aria-describedby={[before, after].filter(Boolean).join(' ')}
        data-slot="input-group-control"
        className={cn(inputGroupControlClassName, 'h-full')}
      />
      {after && (
        <InputGroupAddon id={after} align="inline-end">
          {suffix}
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}

/** A file field's size limit, said under it when the app said nothing else. */
function limitOf(field: FieldSpec): string | undefined {
  return (field.type === 'file' || field.type === 'image') && field.maxSize !== undefined
    ? `Up to ${sizeOf(field.maxSize)}.`
    : undefined
}
