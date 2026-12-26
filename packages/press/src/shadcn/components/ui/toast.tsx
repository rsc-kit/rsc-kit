'use client'

import type { ComponentProps } from 'react'
import { Toast as ToastPrimitive } from '@base-ui/react/toast'
import { CircleCheckIcon, InfoIcon, OctagonXIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from './button.js'

type ToasterProps = ComponentProps<typeof ToastPrimitive.Viewport> & { closeLabel: string }

const ICONS: Record<string, typeof InfoIcon> = {
  success: CircleCheckIcon,
  info: InfoIcon,
  warning: TriangleAlertIcon,
  error: OctagonXIcon,
}

/** One for the page, so code outside a component can say something too. */
const toasts = ToastPrimitive.createToastManager()

/** Shows a toast in the page's Toaster. An error is read out at once; the rest wait for a pause. */
function toast(title: string, type: 'success' | 'info' | 'warning' | 'error' = 'success') {
  toasts.add({ title, type, priority: type === 'error' ? 'high' : 'low' })
}

/** Where toast() is shown: the page's corner, newest first. One a page. */
function Toaster(props: ToasterProps) {
  return (
    <ToastPrimitive.Provider toastManager={toasts}>
      <Toasts {...props} />
    </ToastPrimitive.Provider>
  )
}

function Toasts({ closeLabel, className, ...props }: ToasterProps) {
  const { toasts } = ToastPrimitive.useToastManager()

  return (
    <ToastPrimitive.Portal>
      <ToastPrimitive.Viewport
        data-slot="toaster"
        className={cn(
          'fixed right-4 bottom-4 z-50 flex w-[calc(100vw-2rem)] flex-col gap-2 outline-none sm:right-6 sm:bottom-6 sm:w-90',
          className,
        )}
        {...props}
      >
        {toasts.map((toast) => {
          const Icon = ICONS[toast.type ?? '']

          return (
            <ToastPrimitive.Root
              key={toast.id}
              toast={toast}
              swipeDirection={['right', 'down']}
              data-slot="toast"
              className="rounded-lg border bg-popover text-popover-foreground shadow-lg transition-[opacity,translate] duration-200 [translate:var(--toast-swipe-movement-x)_var(--toast-swipe-movement-y)] data-ending-style:opacity-0 data-limited:hidden data-starting-style:[translate:0_1rem] data-starting-style:opacity-0 data-swiping:duration-0"
            >
              <ToastPrimitive.Content className="flex items-start gap-2.5 p-3 text-sm">
                {Icon && (
                  <Icon className={cn('mt-0.5 size-4 shrink-0', toast.type === 'error' && 'text-destructive')} />
                )}
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <ToastPrimitive.Title className="font-medium wrap-break-word" />
                  <ToastPrimitive.Description className="text-muted-foreground" />
                </div>
                <ToastPrimitive.Close
                  aria-label={closeLabel}
                  render={<Button variant="ghost" size="icon-xs" className="-mt-0.5 -mr-0.5 text-muted-foreground" />}
                >
                  <XIcon />
                </ToastPrimitive.Close>
              </ToastPrimitive.Content>
            </ToastPrimitive.Root>
          )
        })}
      </ToastPrimitive.Viewport>
    </ToastPrimitive.Portal>
  )
}

export { Toaster, toast }
