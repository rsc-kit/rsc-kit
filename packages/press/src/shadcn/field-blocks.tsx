'use client'

import { startTransition, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { inBlock } from '../conditions.js'
import type { BlockSpec, Field as FieldSpec } from '../resource.js'
import { Button } from './components/ui/button.js'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './components/ui/dropdown-menu.js'
import { FieldDescription, FieldError, FieldGroup, FieldLegend, FieldSet } from './components/ui/field.js'
import { controlsOf, FieldList, useConditions, type FieldStates } from './fields.js'
import { format, rowNouns } from '../admin/messages.js'
import { type Columns, gridOf } from './columns.js'
import { useMessages } from './messages.js'
import { useHeading } from './sole.js'
import { BlockKind } from './upload.js'

interface Item {
  key: string
  type: string
  data: Record<string, unknown>
  /** Where a block the record had stood in it, posted back so its write-only values are kept. */
  from?: number
}

/**
 * A list of blocks an editor adds, orders and removes, each with its own
 * fields. Every control stays an ordinary named input - block i's heading is
 * `content.i.heading` - so it submits with the form, is checked by the
 * browser like any other, and shows the server's refusal under itself. Each
 * block keeps a key of its own, so moving one moves what was typed into it.
 */
export function BlocksField({
  field,
  value,
  around,
  error,
  columns,
}: {
  field: FieldSpec
  value: unknown
  /** What the form around it opened with. */
  around: Record<string, unknown>
  error: (name: string) => string | undefined
  /** How its section is laid out, and so each row's fields. */
  columns?: Columns
}) {
  const kinds = field.blocks ?? []
  const messages = useMessages()
  const heading = useHeading(field.name)
  const prefix = useId()
  // A list's rows are its one kind's data, posted as blocks of that kind.
  const list = field.type === 'list'
  const named = rowNouns(field)
  const saved: { type: string; data?: Record<string, unknown>; from?: number }[] = !Array.isArray(value)
    ? []
    : list
      ? (value as Record<string, unknown>[]).map((data) => ({ type: kinds[0]!.name, data: data ?? {} }))
      : (value as { type: string; data?: Record<string, unknown>; from?: number }[])
  // A kind the app no longer offers has no fields to draw; it is left out,
  // and saving drops it.
  const retired = saved.filter((item) => !kinds.some((kind) => kind.name === item.type)).length
  // One that has to hold something opens with the rows it wants, to fill in.
  const wanted = (): Item[] =>
    list && field.required
      ? Array.from({ length: field.rows ?? 0 }, (_, index) => ({
          key: `${prefix}-first-${index}`,
          type: kinds[0]!.name,
          data: { ...kinds[0]!.start },
        }))
      : []
  const [items, setItems] = useState<Item[]>(() => {
    const held = saved
      .filter((item) => kinds.some((kind) => kind.name === item.type))
      .map((item, index) => ({
        key: `${prefix}-${index}`,
        type: item.type,
        data: item.data ?? {},
        ...(typeof item.from === 'number' ? { from: item.from } : {}),
      }))

    return held.length > 0 ? held : wanted()
  })
  const [made, setMade] = useState(0)
  const [asked, setAsked] = useState(field.required)

  // A condition can ask for it later, once the form is open.
  if (asked !== field.required) {
    setAsked(field.required)
    if (field.required && items.length === 0) setItems(wanted())
  }

  // In a transition: a new block may hold a control whose code has not
  // loaded yet, and the block then appears once it has, rather than the
  // nearest Suspense boundary showing its fallback in the meantime.
  const add = (kind: BlockSpec) =>
    startTransition(() => {
      setItems((current) => [...current, { key: `${prefix}-new-${made}`, type: kind.name, data: { ...kind.start } }])
      setMade((count) => count + 1)
    })

  const move = (from: number, to: number) =>
    setItems((current) => {
      const next = [...current]
      const [item] = next.splice(from, 1)

      next.splice(to, 0, item!)

      return next
    })

  const remove = (at: number) => setItems((current) => current.filter((_, index) => index !== at))

  const box = useRef<HTMLDivElement>(null)
  const uniques = useMemo(
    () => (list ? kinds[0]!.fields.filter((inner) => inner.unique).map((inner) => inner.name) : []),
    [list, kinds],
  )
  const taken = useTaken(box, field.name, uniques, items.map((item) => item.key).join(' '))

  return (
    <FieldSet>
      <FieldLegend variant="label" className={heading}>
        {field.label}
      </FieldLegend>
      {field.description && <FieldDescription>{field.description}</FieldDescription>}
      {items.length === 0 && (
        <p className="text-sm text-muted-foreground">{list ? format(messages.noRows, named) : messages.noBlocks}</p>
      )}
      {retired > 0 && (
        <p className="text-sm text-muted-foreground">
          {retired === 1 ? messages.retiredBlock : format(messages.retiredBlocks, { count: retired })}
        </p>
      )}
      <div ref={box} className="contents">
        {items.map((item, index) => {
          const kind = kinds.find((candidate) => candidate.name === item.type)!
          const base = `${field.name}.${index}.`

          return (
            <div key={item.key} className="rounded-lg border">
              <div className="flex items-center gap-1 border-b px-3 py-2">
                <span className="text-sm font-medium">
                  {list ? format(messages.row, { ...named, number: index + 1 }) : kind.label}
                </span>
                <input type="hidden" name={`${base}$type`} value={item.type} />
                {item.from !== undefined && <input type="hidden" name={`${base}$from`} value={item.from} />}
                {field.rowKey && item.data[field.rowKey] != null && (
                  <input type="hidden" name={`${base}$key`} value={String(item.data[field.rowKey])} />
                )}
                <div className="ml-auto flex gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={messages.moveUp}
                    disabled={index === 0}
                    onClick={() => move(index, index - 1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={messages.moveDown}
                    disabled={index === items.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={messages.remove}
                    onClick={() => remove(index)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
              <div className="p-3">
                <FieldGroup className={gridOf(columns)}>
                  <BlockKind value={kind.name}>
                    <BlockFields
                      kind={kind}
                      base={base}
                      data={item.data}
                      around={around}
                      error={error}
                      taken={taken[index]}
                      columns={columns}
                    />
                  </BlockKind>
                </FieldGroup>
              </div>
              {error(`${field.name}.${index}`) && (
                <FieldError className="px-3 pb-3">{error(`${field.name}.${index}`)}</FieldError>
              )}
            </div>
          )
        })}
      </div>
      {error(field.name) && <FieldError>{error(field.name)}</FieldError>}
      <div>
        {list ? (
          <Button type="button" variant="outline" onClick={() => add(kinds[0]!)}>
            <Plus />
            {format(messages.addRow, named)}
          </Button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="outline" />}>
              <Plus />
              {messages.addBlock}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {kinds.map((kind) => (
                <DropdownMenuItem key={kind.name} onClick={() => add(kind)}>
                  {kind.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </FieldSet>
  )
}

/**
 * One block's fields, with their conditions applied as the editor types:
 * read from this block's own controls, so a block's `visible: { when:
 * 'style' }` follows its own style and not another block's.
 */
function BlockFields({
  kind,
  base,
  data,
  around,
  error,
  taken,
  columns,
}: {
  kind: BlockSpec
  base: string
  data: Record<string, unknown>
  /** What the form around it opened with: an amount may be in the currency of one of its fields. */
  around: Record<string, unknown>
  error: (name: string) => string | undefined
  /** A list row's unique fields: the values the other rows picked. */
  taken?: ReadonlyMap<string, ReadonlySet<string>>
  columns: Columns | undefined
}) {
  const box = useRef<HTMLDivElement>(null)
  const fields = useMemo(() => kind.fields.map((inner) => inBlock(inner, base)), [kind, base])
  const values = useMemo(
    () => Object.fromEntries(Object.entries(data).map(([name, value]) => [base + name, value])),
    [data, base],
  )
  const decided = useConditions(box, fields, values)
  const states = useMemo((): FieldStates => {
    if (!taken || taken.size === 0) return decided

    const withheld = new Map(decided.withheld)

    for (const [name, values] of taken)
      withheld.set(base + name, new Set([...(decided.withheld.get(base + name) ?? []), ...values]))

    return { ...decided, withheld }
  }, [decided, taken, base])

  return (
    <div ref={box} className="contents">
      <FieldList
        base={base}
        fields={fields}
        values={{ ...around, ...values }}
        error={error}
        states={states}
        {...(columns ? { columns } : {})}
      />
    </div>
  )
}

/**
 * For each row of a list, what its unique fields may not take: the values
 * another row holds first, read from their controls as they change. `order`
 * changes when a row is added, moved or removed, and the rows are read again.
 */
function useTaken(
  box: RefObject<HTMLElement | null>,
  name: string,
  uniques: string[],
  order: string,
): ReadonlyMap<string, ReadonlySet<string>>[] {
  const [picked, setPicked] = useState<string[][]>([])

  useEffect(() => {
    const element = box.current

    if (!element || uniques.length === 0) return

    const rows = order === '' ? 0 : order.split(' ').length
    const read = () => {
      const data = controlsOf(element)
      const now = Array.from({ length: rows }, (_, at) =>
        uniques.map((unique) => String(data.get(`${name}.${at}.${unique}`) ?? '')),
      )

      setPicked((before) => (JSON.stringify(before) === JSON.stringify(now) ? before : now))
    }

    read()

    // A select sets its hidden input a moment after the click or key that chose it.
    let frame = 0
    const soon = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(read)
    }

    element.addEventListener('change', read)
    document.addEventListener('click', soon)
    document.addEventListener('keyup', soon)

    return () => {
      cancelAnimationFrame(frame)
      element.removeEventListener('change', read)
      document.removeEventListener('click', soon)
      document.removeEventListener('keyup', soon)
    }
  }, [box, name, uniques, order])

  // The first row to hold a value keeps it, as on save, and every other row
  // is refused it: two rows holding the same value do not both give it up
  // and both take it back, again and again.
  return useMemo(
    () =>
      picked.map(
        (_, at) =>
          new Map(
            uniques.map((unique, which) => {
              const owners = new Map<string, number>()

              picked.forEach(
                (row, index) => row[which] !== '' && !owners.has(row[which]!) && owners.set(row[which]!, index),
              )

              return [unique, new Set([...owners].filter(([, owner]) => owner !== at).map(([value]) => value))]
            }),
          ),
      ),
    [picked, uniques],
  )
}
