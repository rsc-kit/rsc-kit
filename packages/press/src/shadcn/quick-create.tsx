'use client'

import { useState, type MouseEvent, type ReactNode, type SyntheticEvent } from 'react'
import Link from '@rsc-kit/core/Link'
import { Plus } from 'lucide-react'
import type { QuickCreate } from '../resource.js'
import { Button } from './components/ui/button.js'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './components/ui/sheet.js'
import { About } from './record-key.js'
import { ResourceForm } from './resource-form.js'

/**
 * A resource's create form in a sheet. The sheet is a portal, so its form is
 * not inside the page's in the document - but React passes a portal's events
 * up the tree it was rendered in, so the sheet's submit and typing would
 * reach a form the + sits in, and save it or mark it changed. They stop here.
 */
export function QuickCreateSheet({
  quick,
  open,
  onOpenChange,
  values = {},
  onCreated,
}: {
  quick: QuickCreate
  open: boolean
  onOpenChange: (open: boolean) => void
  /** What the form starts with: a narrowed relation's other values. */
  values?: Record<string, unknown>
  /** What the save answered. */
  onCreated?: (result: unknown) => void
}) {
  const stop = (event: SyntheticEvent) => event.stopPropagation()

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{quick.title}</SheetTitle>
          {quick.description && (
            <SheetDescription className="max-h-40 overflow-y-auto whitespace-pre-wrap">
              {quick.description}
            </SheetDescription>
          )}
        </SheetHeader>
        <div className="contents" onSubmit={stop} onChange={stop} onInput={stop} onReset={stop} onInvalid={stop}>
          {open && (
            <About value={quick.description ?? null}>
              <ResourceForm
                action={quick.action}
                fields={quick.fields}
                values={{ ...quick.start, ...values }}
                submit={quick.submit}
                {...(quick.checks ? { checks: quick.checks } : {})}
                cancel=""
                sheet={{
                  onCancel: () => onOpenChange(false),
                  onSuccess: (result) => {
                    onOpenChange(false)
                    onCreated?.(result)
                  },
                }}
              />
            </About>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/**
 * New on a list page whose resource is created in a sheet. A link to the
 * create page still - opened in a new tab, or followed without JavaScript -
 * and the sheet once the page can open one. The save refreshes the table.
 */
export function QuickCreateLink({
  href,
  label,
  quick,
  icon,
}: {
  href: string
  label: string
  quick: QuickCreate
  icon?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const opens = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return

    event.preventDefault()
    setOpen(true)
  }

  return (
    <>
      <Button nativeButton={false} render={<Link href={href as never} onClick={opens} />}>
        {icon ?? <Plus />}
        {label}
      </Button>
      <QuickCreateSheet quick={quick} open={open} onOpenChange={setOpen} />
    </>
  )
}
