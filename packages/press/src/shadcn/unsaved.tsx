import { useEffect, useState } from 'react'
import { UnsavedChanges } from '@rsc-kit/core/unsaved-changes'
import type { LeaveRequest } from '@rsc-kit/core/unsaved-changes'
import { useMessages } from './messages.js'

/** Inside a form: asks before a link loses what was typed, in the panel's words and its dialog. */
export function AskBeforeLeaving() {
  return <UnsavedChanges>{(request) => <Ask {...request} />}</UnsavedChanges>
}

/**
 * The dialog, loaded the first time someone leaves with something unsaved.
 * Not lazy(): a chunk that does not load - offline, a deploy - throws into
 * the page's error boundary, and the form it was asking about goes with it.
 * The browser asks instead.
 */
function Ask(request: LeaveRequest) {
  const messages = useMessages()
  const [Dialog, setDialog] = useState<typeof import('./unsaved-dialog.js').UnsavedDialog | null>(null)
  const { open } = request

  useEffect(() => {
    if (!open || Dialog) return

    let current = true

    import('./unsaved-dialog.js').then(
      (module) => current && setDialog(() => module.UnsavedDialog),
      () => {
        if (!current) return
        if (window.confirm(`${messages.leaveUnsaved} ${messages.leaveUnsavedDescription}`)) request.leave()
        else request.stay()
      },
    )

    return () => {
      current = false
    }
  }, [open, Dialog])

  return Dialog && <Dialog {...request} messages={messages} />
}
