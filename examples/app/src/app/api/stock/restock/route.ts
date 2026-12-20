import { changed } from '@rsc-kit/core/changed'
import { restock } from '../../../webhook/store'

/**
 * The supplier's webhook: stock arrived. It changes the data and says which
 * name that was, and every open tab showing the stock section refreshes.
 *
 * The versions live in this process, which is one instance. On several, install
 * a shared version source.
 *
 * Demo only: anyone who can reach this url can post to it, so the page's
 * button can stand in for the supplier. A real webhook checks the sender
 * first - the signature the supplier sends over the raw body, or a shared
 * secret compared in constant time - and answers 401 before changing anything.
 */
export async function POST(): Promise<Response> {
  restock(5)
  await changed('stock')

  return new Response(null, { status: 204 })
}
