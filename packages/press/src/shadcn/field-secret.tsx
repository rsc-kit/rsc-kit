'use client'

import type { Field as FieldSpec } from '../resource.js'
import { CLEAR_SECRET } from '../values.js'
import { Checkbox } from './components/ui/checkbox.js'
import { PasswordInput } from './components/ui/password-input.js'
import { useMessages } from './messages.js'

/**
 * A secret: Base UI's password field, starting empty whatever the record holds -
 * the form is never sent it - with whether one is stored under it, and on an
 * edit that has one the schema lets go of, a Clear that empties it. Left empty, the save keeps it.
 */
export function SecretControl({ id, field, invalid }: { id: string; field: FieldSpec; invalid: boolean }) {
  const messages = useMessages()

  return (
    <>
      <PasswordInput
        id={id}
        name={field.name}
        required={field.required}
        autoComplete="new-password"
        spellCheck={false}
        aria-invalid={invalid || undefined}
        toggleLabel={messages.showPassword}
        {...(field.stored ? { placeholder: messages.secretKeep } : {})}
      />
      {field.stored !== undefined && (
        <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
          <span data-slot="secret-state">{field.stored ? messages.secretSet : messages.secretNotSet}</span>
          {field.stored && !field.kept && (
            <label className="flex items-center gap-2">
              <Checkbox name={CLEAR_SECRET} value={field.name} />
              {messages.secretClear}
            </label>
          )}
        </div>
      )}
    </>
  )
}
