import { changed } from '@rsc-kit/core/changed'
import { events } from '@rsc-kit/core/events'

const total = ((globalThis as { __total?: { n: number } }).__total ??= { n: 0 })

/** The number every tab sees: as it is, then each time it moves. */
export const GET = events(async function* ({ signal }) {
  let sent = -1

  while (!signal.aborted) {
    if (sent !== total.n) yield { n: (sent = total.n) }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
})

export async function POST() {
  total.n++
  await changed('total')

  return Response.json(total)
}
