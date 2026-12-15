'use client'

import { Fragment, lazy, useEffect, useState } from 'react'
import type { RefObject } from 'react'
import { shown, slugify } from '../conditions.js'
import type { Read } from '../conditions.js'
import type { Field as FieldSpec } from '../resource.js'
import { dayOf, localOf } from '../dates.js'
import { sizeOf } from '../uploads.js'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from './components/ui/field.js'
import { Input } from './components/ui/input.js'
import { Textarea } from './components/ui/textarea.js'

// The controls that bring a component library of their own - a select's
// popup, a switch, the blocks' menu, a file's preview - load when a form has
// a field that draws one, so a contact form of text boxes ships none of them.
// None has a Suspense boundary of its own: on the server each resolves inside
// the render, so the HTML is whole for a browser with no JavaScript, and a
// navigation waits for them in its transition rather than showing a fallback.
const SelectControl = lazy(() => import('./field-select.js').then((module) => ({ default: module.SelectControl })))
const SwitchControl = lazy(() => import('./field-switch.js').then((module) => ({ default: module.SwitchControl })))
const BlocksField = lazy(() => import('./field-blocks.js').then((module) => ({ default: module.BlocksField })))
const FileControl = lazy(() => import('./field-file.js').then((module) => ({ default: module.FileControl })))
const CustomField = lazy(() => import('./field-custom.js').then((module) => ({ default: module.CustomField })))

/**
 * Each field as its shadcn control, labelled, with its message under it: the
 * browser's while the value is still wrong, else the server's. Shared by the
 * panel's forms and the public ones, so a field looks and checks the same in
 * both.
 */
/** The controls too wide to share a row. */
const WIDE: ReadonlySet<FieldSpec['type']> = new Set(['textarea', 'blocks', 'file', 'image', 'custom'])

export function FieldList({
  fields,
  values,
  error,
  hidden,
  columns,
  base = '',
}: {
  fields: FieldSpec[]
  values: Record<string, unknown>
  error: (name: string) => string | undefined
  /** The fields whose condition hides them now, from useConditions. */
  hidden?: ReadonlySet<string>
  /** Laid out two to a row: a textarea, blocks or file field still takes the whole row. */
  columns?: 1 | 2
  /** What the names start with inside a block: `content.2.`. It changes as the block moves, and the controls must not be made again for that, so it is left out of their keys. */
  base?: string
}) {
  return fields.map((field) => {
    const key = field.name.slice(base.length)
    const drawn = fieldOf(field, values, error)
    const control = columns === 2 && WIDE.has(field.type) ? <div className="sm:col-span-2">{drawn}</div> : drawn

    if (!field.visible) return <Fragment key={key}>{control}</Fragment>

    // Disabled, a hidden field's controls are neither sent nor checked by the browser.
    const off = hidden?.has(field.name) ?? false

    return (
      <fieldset key={key} disabled={off} hidden={off} className={off ? 'hidden' : 'contents'}>
        {control}
      </fieldset>
    )
  })
}

/**
 * The fields' conditions and slugs, applied while the visitor types: which
 * fields are hidden now, read from the form's own controls - the form stays
 * uncontrolled, so nothing typed is lost to a render. A slug follows its
 * source until it is edited by hand. The server applies both again.
 */
export function useConditions(form: RefObject<HTMLFormElement | null>, fields: FieldSpec[], values: Record<string, unknown>): ReadonlySet<string> {
  const initial: Read = (name) => {
    const value = values[name]

    return typeof value === 'boolean' ? value : value === undefined || value === null ? '' : String(value)
  }
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set(fields.filter((field) => field.visible && !shown(field.visible, initial)).map((field) => field.name)))

  useEffect(() => {
    const element = form.current
    const conditional = fields.filter((field) => field.visible)
    const derived = fields.filter((field) => field.from)

    if (!element || (conditional.length === 0 && derived.length === 0)) return

    const types = new Map(fields.map((field) => [field.name, field.type]))
    // What each slug was last made as: it follows while it still says that.
    const last = new Map(derived.map((field) => [field.name, slugify(String(initial(field.from!.field)))]))

    const update = () => {
      const data = new FormData(element)
      const read: Read = (name) => (types.get(name) === 'toggle' ? data.has(name) : String(data.get(name) ?? ''))

      for (const field of derived) {
        const target = element.elements.namedItem(field.name)
        const made = slugify(String(read(field.from!.field)))

        if (target instanceof HTMLInputElement && (target.value === '' || target.value === last.get(field.name))) target.value = made

        last.set(field.name, made)
      }

      const now = new Set(conditional.filter((field) => !shown(field.visible!, read)).map((field) => field.name))

      setHidden((before) => (before.size === now.size && [...now].every((name) => before.has(name)) ? before : now))
    }
    // A select sets its hidden input after the click or key that chose it,
    // with no event of its own, from a list drawn outside the form - so
    // clicks and keys anywhere are read a frame later.
    const soon = () => requestAnimationFrame(update)
    const typed = [['input', update], ['change', update]] as const
    const chosen = [['click', soon], ['keyup', soon]] as const

    for (const [name, listener] of typed) element.addEventListener(name, listener)
    for (const [name, listener] of chosen) document.addEventListener(name, listener)

    return () => {
      for (const [name, listener] of typed) element.removeEventListener(name, listener)
      for (const [name, listener] of chosen) document.removeEventListener(name, listener)
    }
  }, [form, fields])

  return hidden
}

function fieldOf(field: FieldSpec, values: Record<string, unknown>, error: (name: string) => string | undefined) {
  const id = `field-${field.name}`
  const invalid = !!error(field.name)

  if (field.type === 'blocks') {
    return <BlocksField field={field} value={values[field.name]} error={error} />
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

  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={id}>
        {field.label}
        {field.required && <span className="text-destructive">*</span>}
      </FieldLabel>
      {field.type === 'file' || field.type === 'image' ? (
        <FileControl key={String(values[field.name] ?? '')} id={id} field={field} value={values[field.name]} invalid={invalid} />
      ) : (
        <Control id={id} field={field} value={values[field.name]} invalid={invalid} />
      )}
      {(field.description ?? limitOf(field)) && <FieldDescription>{field.description ?? limitOf(field)}</FieldDescription>}
      {invalid && <FieldError>{error(field.name)}</FieldError>}
    </Field>
  )
}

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

      const { name, validationMessage } = event.target

      event.preventDefault()
      setErrors((current) => (current[name] === validationMessage ? current : { ...current, [name]: validationMessage }))

      // Cancelling the bubble also cancels the browser's focus on the first
      // wrong field. Every control's 'invalid' fires before the next task, so
      // give focus back once, to the first one, after they all have.
      if (!focusing) {
        focusing = true
        setTimeout(() => {
          focusing = false
          const first = element.querySelector<Control>(':invalid')
          const section = first?.closest('details')

          // A collapsed section's control cannot take focus until it is open.
          if (section) section.open = true
          first?.focus()
        })
      }
    }

    const onEdit = (event: Event) => {
      if (!isControl(event.target) || !event.target.name) return

      const { name, validity, validationMessage } = event.target

      setErrors((current) => {
        if (!(name in current)) return current
        if (!validity.valid) return { ...current, [name]: validationMessage }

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
  const lengths = { minLength: field.minLength, maxLength: field.maxLength }

  switch (field.type) {
    case 'textarea':
      return <Textarea {...shared} {...lengths} rows={4} defaultValue={String(value ?? '')} />
    case 'select':
      return <SelectControl id={id} field={field} value={value} invalid={invalid} />
    case 'number':
      return (
        <Input
          {...shared}
          type="number"
          min={field.min}
          max={field.max}
          step={field.step ?? 'any'}
          defaultValue={value === undefined || value === null ? '' : String(value)}
        />
      )
    case 'email':
      return <Input {...shared} {...lengths} type="email" defaultValue={String(value ?? '')} />
    case 'date':
      return <Input {...shared} type="date" defaultValue={dayOf(value)} />
    case 'datetime':
      // In UTC, both ways: the server that reads it back cannot know the visitor's zone.
      return <Input {...shared} type="datetime-local" defaultValue={localOf(value)} />
    default:
      return <Input {...shared} {...lengths} pattern={field.pattern} defaultValue={String(value ?? '')} />
  }
}

/** A file field's size limit, said under it when the app said nothing else. */
function limitOf(field: FieldSpec): string | undefined {
  return (field.type === 'file' || field.type === 'image') && field.maxSize !== undefined ? `Up to ${sizeOf(field.maxSize)}.` : undefined
}
