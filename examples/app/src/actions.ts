'use server'

import { createActionClient } from '@rsc-kit/core/action'
import { revalidate } from '@rsc-kit/core/revalidate'
import { z } from 'zod'
import { addOrder } from './orders'

// A demo with no sign-in, so every action is anyone's to call - and says so.
// An app with accounts builds its actions on a client with a check in
// .use(), and .public() is the exception it writes on purpose.
const open = createActionClient().public()

let total = 0

// Called straight from a client component as an ordinary async function. The
// body never reaches the browser; the call becomes a POST to the page it was made from.
export const addToTotal = open.input(z.number()).handler(async ({ input: amount }) => {
  total += amount

  return total
})

// Marks the orders list stale. The re-rendered list travels back with this
// action's own answer, so the client never makes a second request for it.
export const placeOrder = open.input(z.string()).handler(async ({ input: item }) => {
  await addOrder(item)
  revalidate('orders')

  return { ok: true as const }
})
