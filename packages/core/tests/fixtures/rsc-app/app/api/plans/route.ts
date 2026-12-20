// Reads from the backend and nothing else: the same for everyone, when the
// build can ask.

import { load } from '../../../data'
export async function GET() {
  return Response.json({ plans: await load('Plans.all') })
}
