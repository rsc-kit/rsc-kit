import { connection } from '@rsc-kit/core/request'

// What <WebVitals endpoint="/api/vitals"> sent, kept in memory for the journey to read.
type Batch = { path: string; navigations: number; metrics: Array<{ name: string; value: number; id: string }> }

const log = ((globalThis as { __vitals?: Batch[] }).__vitals ??= [])

export async function POST(request: Request): Promise<Response> {
  log.push((await request.json()) as Batch)

  return new Response(null, { status: 204 })
}

export async function GET(): Promise<Response> {
  await connection()

  return Response.json(log)
}

export function DELETE(): Response {
  log.length = 0

  return new Response(null, { status: 204 })
}
