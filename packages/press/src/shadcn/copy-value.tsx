'use client'

import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from './components/ui/button.js'

/** A value to be copied, whole, with a button that does it. */
export function CopyValue({ label, value, copy }: { label: string; value: string; copy: string }) {
  const [copied, setCopied] = useState(false)

  return (
    <div className="grid gap-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <div className="flex items-center gap-2">
        <code className="max-h-40 min-w-0 flex-1 overflow-y-auto rounded-md bg-muted px-2 py-1 font-mono text-xs break-all whitespace-pre-wrap select-all">
          {value}
        </code>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={copy}
          onClick={() =>
            // Refused, or a page not served over https: the value is selected whole by a click.
            void navigator.clipboard?.writeText(value).then(
              () => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              },
              () => undefined,
            )
          }
        >
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
    </div>
  )
}
