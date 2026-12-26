'use client'

import { lazy, Suspense, useState } from 'react'
import { MoreHorizontal, Trash2 } from 'lucide-react'
import type { RecordButtonsProps, TableBulkAction } from '../admin/theme.js'
import type { Confirming } from './data-table.js'
import { useRun } from './refused.js'
import { Button } from './components/ui/button.js'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/ui/dropdown-menu.js'

const ConfirmDialog = lazy(() => import('./table-confirm.js').then((module) => ({ default: module.ConfirmDialog })))
const InputSheet = lazy(() => import('./quick-create.js').then((module) => ({ default: module.QuickCreateSheet })))

/** How many actions are buttons of their own: the rest, and Delete, are in the menu after them. */
const SHOWN = 2

/**
 * A record's own actions, on its page: what its row's menu offers in the
 * table, asked about and filled in the same way.
 */
export function RecordActions({
  id,
  noun,
  actions,
  inputs = {},
  remove,
  removeConfirm,
  messages,
}: Pick<RecordButtonsProps, 'id' | 'noun' | 'actions' | 'inputs' | 'remove' | 'removeConfirm' | 'messages'>) {
  const [running, runThen] = useRun()
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  // Kept once opened, so the dialog and the sheet can animate closed.
  const [asked, setAsked] = useState(false)
  const [inputting, setInputting] = useState<TableBulkAction | null>(null)
  const [inputOpen, setInputOpen] = useState(false)

  const offered = actions?.actions ?? []
  const rest = offered.slice(SHOWN)
  // One without an icon lines up with the ones that have one.
  const iconed = !!remove || rest.some((action) => action.icon)

  const confirm = (next: Confirming) => {
    setAsked(true)
    setConfirming(next)
  }

  const run = (work: () => Promise<unknown> | undefined) => runThen(work, () => setConfirming(null))

  const start = (action: TableBulkAction) => {
    // Its form is what asks: a destructive one with input is not asked twice.
    if (action.fields && actions?.submit) {
      setInputting(action)
      setInputOpen(true)
    } else if (action.destructive) confirm({ action, row: id })
    else run(() => actions?.run(action.name, id))
  }

  return (
    <>
      {offered.slice(0, SHOWN).map((action) => (
        <Button key={action.name} variant="outline" disabled={running} onClick={() => start(action)}>
          {action.icon}
          {action.label}
        </Button>
      ))}
      {(rest.length > 0 || remove) && (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label={messages.actions} />}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            {rest.map((action) => (
              <DropdownMenuItem
                key={action.name}
                disabled={running}
                {...(iconed && !action.icon ? { inset: true } : {})}
                onClick={() => start(action)}
              >
                {action.icon}
                {action.label}
              </DropdownMenuItem>
            ))}
            {rest.length > 0 && remove && <DropdownMenuSeparator />}
            {remove && (
              <DropdownMenuItem variant="destructive" onClick={() => confirm({ id })}>
                <Trash2 />
                {messages.delete}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {inputting && actions?.submit && (
        <Suspense fallback={null}>
          <InputSheet
            key={inputting.name}
            quick={{
              title: inputting.label,
              submit: inputting.label,
              ...(inputting.destructive ? { destructive: true } : {}),
              fields: inputting.fields ?? [],
              ...(inputting.start ? { start: inputting.start } : {}),
              action: actions.submit.bind(null, inputting.name, id),
              ...(inputs[inputting.name]?.description ? { description: inputs[inputting.name]!.description! } : {}),
            }}
            values={inputs[inputting.name]?.values ?? {}}
            row={id}
            open={inputOpen}
            onOpenChange={setInputOpen}
          />
        </Suspense>
      )}

      {asked && (
        <Suspense fallback={null}>
          <ConfirmDialog
            confirming={confirming}
            noun={noun}
            busy={running}
            messages={messages}
            {...(removeConfirm ? { removeConfirm } : {})}
            onCancel={() => setConfirming(null)}
            onConfirm={() => {
              if (confirming && 'row' in confirming) run(() => actions?.run(confirming.action.name, confirming.row))
              else run(() => remove?.(id))
            }}
          />
        </Suspense>
      )}
    </>
  )
}
