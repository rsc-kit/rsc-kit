import { useEffect, useState } from 'react'
import type { RefObject } from 'react'
import { flushSync } from 'react-dom'
import { cn } from 'cn'
import { SAVE_OVER } from '../values.js'
import { Button, buttonVariants } from './components/ui/button.js'
import { useMessages } from './messages.js'

/** The version a record is at now, where a save was refused for its having changed; else null. */
const changedIn = (refusal: unknown): string | null =>
  (refusal as { changed?: { version: string } } | null | undefined)?.changed?.version ?? null

/**
 * Under a save refused because the record changed since its form was opened:
 * a look at the latest, in a tab of its own so what was typed stays, and
 * saving over it. That names the version the visitor was told of, so a change
 * after it is refused again.
 */
export function Changed({ refusal, form }: { refusal: unknown; form: RefObject<HTMLFormElement | null> }) {
  const messages = useMessages()
  const version = changedIn(refusal)
  const [over, setOver] = useState<string | null>(null)

  // Told of a newer one: what was chosen was about the one before.
  useEffect(() => {
    if (version !== null) setOver(null)
  }, [refusal, version])

  return (
    <>
      {/* Kept through a refusal of another kind - who are you, a field - which the save may meet after this one. */}
      {over !== null && <input type="hidden" name={SAVE_OVER} value={over} />}
      {version !== null && (
        <div className="flex flex-wrap gap-2">
          {/* This page's own address, whatever it is. */}
          <a
            href=""
            target="_blank"
            rel="noreferrer"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
          >
            {messages.seeLatest}
          </a>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              flushSync(() => setOver(version))
              form.current?.requestSubmit()
            }}
          >
            {messages.saveAnyway}
          </Button>
        </div>
      )}
    </>
  )
}
