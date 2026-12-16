import type { LeaveRequest } from '@rsc-kit/core/unsaved-changes'
import type { Messages } from '../admin/messages.js'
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

export function UnsavedDialog({ open, stay, leave, messages }: LeaveRequest & { messages: Messages }) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && stay()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{messages.leaveUnsaved}</AlertDialogTitle>
          <AlertDialogDescription>{messages.leaveUnsavedDescription}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{messages.stay}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={leave}>
            {messages.leave}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
