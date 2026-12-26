'use client'

import { format } from '../admin/messages.js'
import type { ShowOnce } from '../shown.js'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './components/ui/alert-dialog.js'
import { CopyValue } from './copy-value.js'
import { useMessages } from './messages.js'

/**
 * What is shown once. Its button is the only way out: a stray Escape would
 * lose what nobody can read again.
 */
export function ShowOnceDialog({
  open,
  shown,
  onDone,
  onClosed,
}: {
  open: boolean
  shown: ShowOnce
  onDone: () => void
  onClosed: () => void
}) {
  const messages = useMessages()

  return (
    <AlertDialog open={open} onOpenChangeComplete={(next) => !next && onClosed()}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>{shown.title ?? messages.shownOnce}</AlertDialogTitle>
          <AlertDialogDescription>{shown.description ?? messages.shownOnceDescription}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid min-w-0 gap-3">
          {Object.entries(shown.values).map(([label, value]) => (
            <CopyValue key={label} label={label} value={value} copy={format(messages.copyValue, { label })} />
          ))}
        </div>
        <AlertDialogFooter>
          <AlertDialogAction onClick={onDone}>{messages.secretCopied}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
