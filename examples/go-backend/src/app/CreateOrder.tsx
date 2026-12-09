'use client'
import { useState } from 'react'
// Written by the build from rsc-host.json, which the Go process
// writes from the actions it registered. A "use server" module per class:
// Orders.create is create in server-actions/orders.
import * as orders from '../server-actions/orders'

export function CreateOrder() {
  const [created, setCreated] = useState<string | null>(null)
  const [refused, setRefused] = useState<string | null>(null)

  return (
    <form
      action={async (data) => {
        // The form itself: the stub sends its fields as Go's NewOrder, and
        // resolves with an ActionResult whose data is typed as Go's Created.
        const result = await orders.create(data)
        // A redirect (an expired session, a guard): the page is already on
        // its way, nothing to show.
        if (result.redirected) return
        // A refusal (rsckit.Refuse) resolves too, with its message.
        setRefused(result.serverError ?? null)
        if (result.data) setCreated(result.data.created)
      }}
    >
      <input name="name" placeholder="A new order" required />
      <button>Create in Go</button>
      {created && <p>Created {created}.</p>}
      {refused && <p role="alert">{refused}</p>}
    </form>
  )
}
