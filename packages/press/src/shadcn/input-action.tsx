'use client'

import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import type { QuickCreate } from '../resource.js'
import { Button } from './components/ui/button.js'

const InputSheet = lazy(() => import('./quick-create.js').then((module) => ({ default: module.QuickCreateSheet })))

/**
 * A resource's action that asks for input: a button that opens its form in a
 * sheet. The sheet needs JavaScript, so until the page has it the button is
 * disabled rather than doing nothing.
 */
export function InputAction({ label, icon, input }: { label: string; icon?: ReactNode; input: QuickCreate }) {
  const [ready, setReady] = useState(false)
  // Kept once opened, so the sheet can animate closed.
  const [asked, setAsked] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => setReady(true), [])

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={!ready}
        onClick={() => {
          setAsked(true)
          setOpen(true)
        }}
      >
        {icon}
        {label}
      </Button>
      {asked && (
        <Suspense fallback={null}>
          <InputSheet quick={input} open={open} onOpenChange={setOpen} />
        </Suspense>
      )}
    </>
  )
}
