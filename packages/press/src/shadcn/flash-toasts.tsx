'use client'

import { useFlash } from '@rsc-kit/core/useFlash'
import { toast, Toaster } from './components/ui/toast.js'
import { useMessages } from './messages.js'

/** Each message a save or delete flashed, as a toast: "Product saved." on the list the save lands on. */
export function FlashToasts() {
  useFlash(({ message, kind }) => toast(message, kind))

  return <Toaster closeLabel={useMessages().close} />
}
