'use client'

import { createOrder } from './actions'

/**
 * The ledger's order form: a client component importing the action, so the
 * ledger shows it only across the "use client" boundary - which is where the
 * build has to look to let the ledger be posted it.
 */
export function OrderForm() {
  return (
    <form id="order" action={async (form) => void (await createOrder(form as never))}>
      <input name="name" />
      <input name="quantity" />
    </form>
  )
}
