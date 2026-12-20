/**
 * Declining on purpose, with data the page can act on.
 *
 * A delete refused because something is still attached: the message is meant
 * to be seen, and the attached things are what the dialog links to. Neither a
 * validation error - the input was fine - nor a failure, whose message
 * onError replaces.
 */

import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { createActionClient, refuse, turnedAwayStatus } from '../../src/action'
import { NotFoundSignal } from '../../src/notFound'
import { ServerAuthenticationError, ServerAuthorizationError } from '../../src/js/errors'
import { queryRefusal } from '../../src/query'

const action = createActionClient({ onError: () => 'Something went wrong.' })
const blockers = z.object({ blockers: z.array(z.object({ id: z.number(), href: z.string() })) })

describe('refuse()', () => {
  test('arrives as the message beside the checked data', async () => {
    const remove = action
      .input(z.object({ id: z.number() }))
      .refusal(blockers)
      .handler(async ({ input, refuse }) => {
        return refuse('Still in use', { blockers: [{ id: input.id + 1, href: '/orders/2' }] })
      })

    expect(await remove({ id: 1 })).toEqual({
      serverError: 'Still in use',
      refusal: { blockers: [{ id: 2, href: '/orders/2' }] },
    })
  })

  test("its message is never replaced by onError's", async () => {
    const remove = action.handler(async () => refuse('That slot was just taken'))

    expect(await remove()).toEqual({ serverError: 'That slot was just taken' })
  })

  test('from a middleware, or anything the handler calls', async () => {
    const quota = action
      .refusal(z.object({ plan: z.string() }))
      .use(async () => refuse('Over your plan', { plan: 'free' }))
      .handler(async () => 'never')

    expect(await quota()).toEqual({ serverError: 'Over your plan', refusal: { plan: 'free' } })
  })

  test('data with no declared schema never reaches the page', async () => {
    const error = console.error
    const said: string[] = []

    console.error = (...args: unknown[]) => void said.push(args.map(String).join(' '))

    try {
      const remove = action.handler(async () => refuse('Still in use', { secret: 'internal' }))

      expect(await remove()).toEqual({ serverError: 'Still in use' })
      expect(said.join('\n')).toContain('declares no .refusal(schema)')
    } finally {
      console.error = error
    }
  })

  test('data the schema does not accept is a bug in the server, answered as one', async () => {
    const remove = action.refusal(blockers).handler(async () => refuse('Still in use', { blockers: 'nope' } as never))

    expect(await remove()).toEqual({ serverError: 'Something went wrong.' })
  })

  test('a read keeps the message, and carries the checked data on the error', async () => {
    const read = action
      .refusal(z.object({ plan: z.string() }))
      .query(async () => refuse('Upgrade to see this', { plan: 'pro' }))
    const error = (await read().catch((e) => e)) as Error & { refusal?: unknown }

    expect(error.message).toBe('Upgrade to see this')
    expect(error.refusal).toEqual({ plan: 'pro' })
  })
})

describe('turned away, behind a plain function', () => {
  // The action endpoint answers a plain "use server" function's throw with
  // this, rather than a 500.
  test('signed out, not allowed and notFound() are turned away, and a failure is not', () => {
    expect(turnedAwayStatus(new ServerAuthenticationError('Unauthenticated.'))).toBe(401)
    expect(turnedAwayStatus(new ServerAuthorizationError('No.'))).toBe(403)
    expect(turnedAwayStatus(new NotFoundSignal())).toBe(404)
    expect(turnedAwayStatus(new Error('boom'))).toBeNull()
  })
})
