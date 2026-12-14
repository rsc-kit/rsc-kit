// A backend stub answers as an action built on the client does.
//
// The build writes every backend action's stub as a call to hostAction(): the
// backend's value is the result's data, its refusals the result's serverError
// or validationErrors. Nothing the backend answers throws; a failure and a
// redirect do.

import { afterEach, describe, expect, test } from 'bun:test'
import { createActionClient, fieldErrors, limitOf, refuse, type ActionResult } from '../../src/action'
import { hostAction } from '../../src/formArgs'
import { ServerAuthenticationError } from '../../src/js/errors'
import { notFound } from '../../src/notFound'
import { isRedirectSignal } from '../../src/redirectDigest'
import { redirect } from '../../src/redirect'

type Backend = (name: string, ...args: unknown[]) => Promise<unknown>

const answering = (backend: Backend) => {
  ;(globalThis as { __testBackend?: Backend }).__testBackend = backend
}

afterEach(() => {
  delete (globalThis as { __testBackend?: Backend }).__testBackend
})

// What a generated stub is: typed HostResult, which a handler unwraps.
const stub = (args: unknown[] = []) => hostAction('__testBackend', 'Orders.cancel', args, [])
// Read as the ActionResult it is at runtime: the brand is a type, never a key.
const call = (args: unknown[] = []): Promise<ActionResult<unknown, unknown>> => stub(args)

describe('hostAction', () => {
  test("the backend's value is the data, and it is called with the function's name and arguments", async () => {
    const seen: unknown[] = []

    answering(async (name, ...args) => {
      seen.push(name, args)

      return { id: 7 }
    })

    expect(await call([7])).toEqual({ data: { id: 7 } })
    expect(seen).toEqual(['Orders.cancel', [7]])
  })

  test('a void method answers with no data', async () => {
    answering(async () => undefined)

    expect((await call()).data).toBeUndefined()
  })

  test("a refusal is the serverError, its message as written", async () => {
    answering(async () => refuse('Already shipped', undefined, { status: 409 }))

    expect(await call()).toEqual({ serverError: 'Already shipped' })
  })

  test("a backend's 429 is a rate limit, with its wait, for the host to answer with", async () => {
    answering(async () => refuse('Too Many Attempts.', undefined, { status: 429, retryAfter: 42 }))

    const result = await call()

    expect(result).toEqual({ serverError: 'Too Many Attempts.' })
    expect(limitOf(result)).toBe(42)
    expect(Object.keys(result)).toEqual(['serverError'])
  })

  test("a backend's 429 without a wait is still a rate limit; another refusal is not", async () => {
    answering(async () => refuse('Slow down.', undefined, { status: 429 }))
    expect(limitOf(await call())).toBeNull()

    answering(async () => refuse('Already shipped', undefined, { status: 409 }))
    expect(limitOf(await call())).toBeUndefined()
  })

  test("a refusal with data carries it as the refusal, as the backend wrote it", async () => {
    const blockers = [{ id: 7, href: '/orders/7' }]

    answering(async () => refuse('Still in use', { blockers }))

    expect(await call()).toEqual({ serverError: 'Still in use', refusal: { blockers } })
  })

  test('invalid fields are the validationErrors', async () => {
    answering(async () => fieldErrors({ name: 'Name is required' }))

    expect(await call()).toEqual({ validationErrors: { name: ['Name is required'] } })
  })

  test('not signed in, not allowed and not found are the serverError', async () => {
    answering(async () => {
      throw new ServerAuthenticationError('Sign in first.')
    })

    expect(await call()).toEqual({ serverError: 'Sign in first.' })

    answering(async () => notFound())

    expect(Object.keys(await call())).toEqual(['serverError'])
  })

  test('a redirect is thrown on, for the endpoint to answer', async () => {
    answering(async () => redirect('/login'))

    const thrown = await call().catch((error: unknown) => error)

    expect(isRedirectSignal(thrown)).toBe(true)
  })

  test('a failure is thrown on', async () => {
    answering(async () => {
      throw new Error('connection refused')
    })

    await expect(call()).rejects.toThrow('connection refused')
  })

  test('its mark never reaches the browser: it is not an own enumerable key', async () => {
    answering(async () => 'ok')

    const result = await call()

    expect(Object.keys(result)).toEqual(['data'])
    expect(JSON.parse(JSON.stringify(result))).toEqual({ data: 'ok' })
  })
})

describe('a handler returning a stub result', () => {
  const client = createActionClient().public()
  const cancel = client.handler(async () => stub())

  test("hands the backend's data on as its own", async () => {
    answering(async () => 'Cancelled')

    expect(await cancel()).toEqual({ data: 'Cancelled' })
  })

  test("hands a backend's 429 on as a rate limit of its own", async () => {
    answering(async () => refuse('Too Many Attempts.', undefined, { status: 429, retryAfter: 42 }))

    expect(limitOf(await cancel())).toBe(42)
  })

  test('hands a refusal on as its own, not as data', async () => {
    answering(async () => refuse('Already shipped'))

    expect(await cancel()).toEqual({ serverError: 'Already shipped' })
  })

  test('hands invalid fields on as its own', async () => {
    answering(async () => fieldErrors({ name: 'Name is required' }))

    expect(await cancel()).toEqual({ validationErrors: { name: ['Name is required'] } })
  })

  test('a query returning one returns the data, and throws the refusal', async () => {
    const read = client.query(async () => stub())

    answering(async () => [1, 2])
    expect(await read()).toEqual([1, 2])

    answering(async () => refuse('Not yours'))
    await expect(read()).rejects.toThrow('Not yours')
  })

  test("another action's result is data, as it always was", async () => {
    const inner = client.handler(async () => 'inner')
    const outer = client.handler(async () => inner())

    expect(await outer()).toEqual({ data: { data: 'inner' } })
  })
})
