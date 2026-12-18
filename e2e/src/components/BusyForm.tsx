'use client'

import { useState } from 'react'
import { Form } from '@rsc-kit/core/form'
import { useAction } from '@rsc-kit/core/useAction'
import { busy, deleteProject, invalid, runCron } from '../actions'

// A form posting to an action the backend turns down.
export function BusyForm() {
  return (
    <Form action={busy}>
      {({ formError }) => (
        <>
          <button type="submit" id="submit">
            submit
          </button>
          {formError && (
            <p id="form-error" role="alert">
              {formError}
            </p>
          )}
        </>
      )}
    </Form>
  )
}

// The same stub awaited directly, as a button's handler does. The refusal is
// in the result, as an action built on the client answers one.
export function BusyDirect() {
  const [said, setSaid] = useState('idle')

  return (
    <button
      id="direct"
      onClick={async () => {
        const result = await busy()

        setSaid(result.serverError === undefined ? 'success' : `refused: ${result.serverError}`)
      }}
    >
      {said}
    </button>
  )
}

// The same for an input the backend refused: in a form, awaited directly, and
// through useAction. Each must see the fields.
export function InvalidForm() {
  return (
    <Form action={invalid}>
      {({ error, formError }) => (
        <>
          <input name="name" />
          <button type="submit" id="invalid-submit">
            submit
          </button>
          {error('name') && <p id="invalid-field">{error('name')}</p>}
          {formError && <p id="invalid-form">{formError}</p>}
        </>
      )}
    </Form>
  )
}

export function InvalidDirect() {
  const [said, setSaid] = useState('idle')

  return (
    <button
      id="invalid-direct"
      onClick={async () => {
        const { validationErrors } = await invalid()

        setSaid(validationErrors ? `invalid: ${validationErrors.name?.[0]} / ${validationErrors['']?.[0]}` : 'success')
      }}
    >
      {said}
    </button>
  )
}

export function InvalidAction() {
  const { execute, result } = useAction(invalid)

  return (
    <button id="invalid-action" onClick={() => execute()}>
      {result.validationErrors?.name?.[0] ?? 'idle'}
    </button>
  )
}

// A backend action whose record is gone, in a form and awaited directly.
export function GoneForm() {
  return (
    <Form action={runCron}>
      {({ formError }) => (
        <>
          <button type="submit" id="gone-submit">
            run
          </button>
          {formError && (
            <p id="gone-error" role="alert">
              {formError}
            </p>
          )}
        </>
      )}
    </Form>
  )
}

export function GoneDirect() {
  const [said, setSaid] = useState('idle')

  return (
    <button
      id="gone-direct"
      onClick={async () => {
        const result = await runCron()

        setSaid(result.serverError === undefined ? 'success' : `refused: ${result.serverError}`)
      }}
    >
      {said}
    </button>
  )
}

// A backend refusal with data: the message is formError, the data formRefusal,
// as the backend wrote it - unknown, so narrowed here.
type Blockers = { blockers: { id: number; href: string }[] }

export function BlockedForm() {
  return (
    <Form action={deleteProject}>
      {({ formError, formRefusal }) => (
        <>
          <button type="submit" id="blocked-submit">
            delete
          </button>
          {formError && (
            <p id="blocked-error" role="alert">
              {formError}
            </p>
          )}
          {(formRefusal as Blockers | undefined)?.blockers.map((b) => (
            <a key={b.id} className="blocker" href={b.href}>
              Order {b.id}
            </a>
          ))}
        </>
      )}
    </Form>
  )
}
