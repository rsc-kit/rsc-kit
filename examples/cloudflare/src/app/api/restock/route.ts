import { changed } from '@rsc-kit/core/changed'
import { restock } from '../../../versions'

/**
 * The supplier's webhook: more stock arrived, and every tab showing it refreshes.
 *
 * Demo only: anyone who can reach this url can post to it, so the page's
 * button can stand in for the supplier. A real webhook checks the sender
 * first - the signature the supplier sends over the raw body, or a shared
 * secret compared in constant time - and answers 401 before changing anything.
 */
export async function POST(): Promise<Response> {
  await restock(5)
  await changed('stock')

  return new Response(null, { status: 204 })
}
