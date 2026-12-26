import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './components/ui/alert-dialog.js'
import type { Confirming } from './data-table.js'
import { counted, format, nouns } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'

/**
 * What the table asks before a row's delete or a destructive bulk action.
 * Loaded by data-table.tsx the first time it asks, so a list nobody deletes
 * from never downloads it.
 */
export function ConfirmDialog({
  confirming,
  noun,
  busy,
  messages,
  removeConfirm,
  onCancel,
  onConfirm,
}: {
  confirming: Confirming | null
  noun: { one: string; many: string }
  busy: boolean
  messages: Messages
  /** What the resource says of a delete, one row's or the ticked rows'. */
  removeConfirm?: string
  onCancel: () => void
  onConfirm: () => void
}) {
  const acting = confirming !== null && 'action' in confirming

  return (
    <AlertDialog open={confirming !== null} onOpenChange={(open) => !open && !busy && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{confirmTitle(confirming, noun, messages)}</AlertDialogTitle>
          <AlertDialogDescription>{confirmDescription(confirming, messages, removeConfirm)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{messages.cancel}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={busy} onClick={onConfirm}>
            {acting ? (busy ? messages.working : confirming.action.label) : busy ? messages.deleting : messages.delete}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function confirmTitle(confirming: Confirming | null, noun: { one: string; many: string }, messages: Messages): string {
  const named = nouns(noun.one, noun.many)

  if (!confirming || 'id' in confirming) return format(messages.confirmDelete, named)
  if ('row' in confirming) return format(messages.confirmRowAction, { ...named, label: confirming.action.label })

  const { action, ids } = confirming
  const many = counted(ids.length, noun.one, noun.many)

  return action.name === 'delete'
    ? format(messages.confirmBulkDelete, many)
    : format(messages.confirmBulkAction, { ...many, label: action.label })
}

function confirmDescription(confirming: Confirming | null, messages: Messages, removeConfirm?: string): string {
  if (confirming && 'row' in confirming) return confirming.action.confirm ?? messages.confirmUndone
  if (confirming && 'ids' in confirming && confirming.action.name !== 'delete')
    return confirming.action.confirm ?? messages.confirmUndone

  if (removeConfirm) return removeConfirm

  const many = confirming !== null && 'ids' in confirming && confirming.ids.length > 1

  return many ? messages.confirmDeleteMany : messages.confirmDeleteOne
}
