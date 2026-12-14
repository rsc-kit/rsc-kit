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

/**
 * What the table asks before a row's delete or a destructive bulk action.
 * Loaded by data-table.tsx the first time it asks, so a list nobody deletes
 * from never downloads it.
 */
export function ConfirmDialog({
  confirming,
  noun,
  busy,
  onCancel,
  onConfirm,
}: {
  confirming: Confirming | null
  noun: { one: string; many: string }
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const acting = confirming !== null && 'action' in confirming

  return (
    <AlertDialog open={confirming !== null} onOpenChange={(open) => !open && !busy && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{confirmTitle(confirming, noun)}</AlertDialogTitle>
          <AlertDialogDescription>{confirmDescription(confirming)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={busy} onClick={onConfirm}>
            {acting ? (busy ? 'Working…' : confirming.action.label) : busy ? 'Deleting…' : 'Delete'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function confirmTitle(confirming: Confirming | null, noun: { one: string; many: string }): string {
  if (!confirming || 'id' in confirming) return `Delete this ${noun.one.toLowerCase()}?`
  if ('row' in confirming) return `${confirming.action.label} this ${noun.one.toLowerCase()}?`

  const { action, ids } = confirming
  const counted = `${ids.length} ${(ids.length === 1 ? noun.one : noun.many).toLowerCase()}`

  return action.name === 'delete' ? `Delete ${counted}?` : `${action.label}: ${counted}?`
}

function confirmDescription(confirming: Confirming | null): string {
  if (confirming && 'row' in confirming) return 'This cannot be undone.'
  if (confirming && 'ids' in confirming && confirming.action.name !== 'delete') return 'This cannot be undone.'

  const many = confirming !== null && 'ids' in confirming && confirming.ids.length > 1

  return `${many ? 'They are' : 'It is'} removed for good. This cannot be undone.`
}
