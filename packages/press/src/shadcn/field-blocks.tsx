import { startTransition, useId, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { inBlock } from '../conditions.js'
import type { BlockSpec, Field as FieldSpec } from '../resource.js'
import { Button } from './components/ui/button.js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/ui/dropdown-menu.js'
import { FieldDescription, FieldError, FieldGroup, FieldLegend, FieldSet } from './components/ui/field.js'
import { FieldList, useConditions } from './fields.js'
import { format } from '../admin/messages.js'
import { useMessages } from './messages.js'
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
export function BlocksField({ field, value, error }: { field: FieldSpec; value: unknown; error: (name: string) => string | undefined }) {
  const kinds = field.blocks ?? []
  const messages = useMessages()
  const prefix = useId()
  // A list's rows are its one kind's data, posted as blocks of that kind.
  const list = field.type === 'list'
  const saved: { type: string; data?: Record<string, unknown>; from?: number }[] = !Array.isArray(value) ? [] : list ? (value as Record<string, unknown>[]).map((data) => ({ type: kinds[0]!.name, data: data ?? {} })) : (value as { type: string; data?: Record<string, unknown>; from?: number }[])
  // A kind the app no longer offers has no fields to draw; it is left out,
  // and saving drops it.
  const retired = saved.filter((item) => !kinds.some((kind) => kind.name === item.type)).length
  const [items, setItems] = useState<Item[]>(() =>
    saved
      .filter((item) => kinds.some((kind) => kind.name === item.type))
      .map((item, index) => ({ key: `${prefix}-${index}`, type: item.type, data: item.data ?? {}, ...(typeof item.from === 'number' ? { from: item.from } : {}) })),
  )
  const [made, setMade] = useState(0)

  // In a transition: a new block may hold a control whose code has not
  // loaded yet, and the block then appears once it has, rather than the
  // nearest Suspense boundary showing its fallback in the meantime.
  const add = (kind: BlockSpec) =>
    startTransition(() => {
      setItems((current) => [...current, { key: `${prefix}-new-${made}`, type: kind.name, data: {} }])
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

  return (
    <FieldSet>
      <FieldLegend variant="label">{field.label}</FieldLegend>
      {field.description && <FieldDescription>{field.description}</FieldDescription>}
      {items.length === 0 && <p className="text-sm text-muted-foreground">{list ? messages.noRows : messages.noBlocks}</p>}
      {retired > 0 && (
        <p className="text-sm text-muted-foreground">{retired === 1 ? messages.retiredBlock : format(messages.retiredBlocks, { count: retired })}</p>
      )}
      {items.map((item, index) => {
        const kind = kinds.find((candidate) => candidate.name === item.type)!
        const base = `${field.name}.${index}.`

        return (
          <div key={item.key} className="rounded-lg border">
            <div className="flex items-center gap-1 border-b px-3 py-2">
              <span className="text-sm font-medium">{list ? format(messages.row, { number: index + 1 }) : kind.label}</span>
              <input type="hidden" name={`${base}type`} value={item.type} />
              {item.from !== undefined && <input type="hidden" name={`${base}from`} value={item.from} />}
              <div className="ml-auto flex gap-1">
                <Button type="button" variant="ghost" size="icon-sm" aria-label={messages.moveUp} disabled={index === 0} onClick={() => move(index, index - 1)}>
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
                <Button type="button" variant="ghost" size="icon-sm" aria-label={messages.remove} onClick={() => remove(index)}>
                  <Trash2 />
                </Button>
              </div>
            </div>
            <div className="p-3">
              <FieldGroup>
                <BlockKind value={kind.name}>
                  <BlockFields kind={kind} base={base} data={item.data} error={error} />
                </BlockKind>
              </FieldGroup>
            </div>
            {error(`${field.name}.${index}`) && <FieldError className="px-3 pb-3">{error(`${field.name}.${index}`)}</FieldError>}
          </div>
        )
      })}
      {error(field.name) && <FieldError>{error(field.name)}</FieldError>}
      <div>
        {list ? (
          <Button type="button" variant="outline" onClick={() => add(kinds[0]!)}>
            <Plus />
            {messages.addRow}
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
function BlockFields({ kind, base, data, error }: { kind: BlockSpec; base: string; data: Record<string, unknown>; error: (name: string) => string | undefined }) {
  const box = useRef<HTMLDivElement>(null)
  const fields = useMemo(() => kind.fields.map((inner) => inBlock(inner, base)), [kind, base])
  const values = useMemo(() => Object.fromEntries(Object.entries(data).map(([name, value]) => [base + name, value])), [data, base])
  const states = useConditions(box, fields, values)

  return (
    <div ref={box} className="contents">
      <FieldList base={base} fields={fields} values={values} error={error} states={states} />
    </div>
  )
}
