import { limiter, visitorKey } from '@rsc-kit/core/rate-limit'
import { store } from '@/rate-limit-store'

const asks = limiter({ name: 'limited', max: 5, windowMs: 10_000, store })

/** Five asks in ten seconds from one address, counted in D1. */
export async function POST(): Promise<Response> {
  const { allowed, retryAfter } = await asks.attempt(visitorKey())

  if (!allowed)
    return new Response('Too many requests', { status: 429, headers: { 'Retry-After': String(retryAfter) } })

  return Response.json({ visitor: visitorKey() })
}
