/**
 * What a failed server action gives back.
 *
 * The response is JSON or a redirect header, never a Flight stream. Handing
 * one to the Flight decoder does not surface the server's message — it
 * surfaces the decoder's own confusion, which is what reached applications:
 * "enqueueModel is not a function" for a refusal that had a perfectly good
 * message attached, and "Connection closed." for a validation failure whose
 * field errors had arrived intact.
 */

import { describe, expect, spyOn, test } from 'bun:test'
import {
  ServerRedirectError,
  reportClientFailure,
  throwForFailedAction,
  throwForFailedPayload,
} from '../../src/js/errors'
import { createActionClient, isActionValidationError } from '../../src/action'

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })

describe('a failed action response', () => {
  test('a stream is left alone to be decoded', async () => {
    await expect(throwForFailedAction(new Response('flight', { status: 200 }))).resolves.toBeUndefined()
  })

  test('a redirect is a location, whatever the status', async () => {
    // An expired session answers this way. The destination is the login page,
    // not a message for a form to display.
    const response = new Response('', { status: 401, headers: { 'X-RSC-Redirect': '/login' } })

    const err = await throwForFailedAction(response).catch((e) => e)

    expect(err).toBeInstanceOf(ServerRedirectError)
    expect((err as ServerRedirectError).location).toBe('/login')
  })

  test("an action's own redirect is a 204 with the header, and is followed", async () => {
    // What the host answers when the action threw redirect(): ok, no body,
    // the destination in the header. Read after `ok`, this fell through to
    // the Flight decoder with nothing to decode, and the form hung.
    const response = new Response(null, { status: 204, headers: { 'X-RSC-Redirect': '/orders/42' } })
    const err = await throwForFailedAction(response).catch((e) => e)

    expect(err).toBeInstanceOf(ServerRedirectError)
    expect((err as ServerRedirectError).location).toBe('/orders/42')
  })

  test('a redirect wins over the status it arrived with', async () => {
    const response = json(401, { message: 'ignored' }, { 'X-RSC-Redirect': '/login' })

    expect(await throwForFailedAction(response).catch((e) => e)).toBeInstanceOf(ServerRedirectError)
  })

  test('anything else says what the status was', async () => {
    const err = await throwForFailedAction(new Response('', { status: 500 })).catch((e) => e)

    expect((err as Error).message).toContain('500')
  })
})

describe('a failed page payload', () => {
  test('a good response is left to be decoded', () => {
    expect(() => throwForFailedPayload(new Response('flight', { status: 200 }))).not.toThrow()
  })

  test('a failure says what the status was', () => {
    // A PPR route's shell is real HTML with a 200, and everything below its
    // Suspense boundaries arrives in a second request. When that one fails
    // there is nothing on screen to say so: the skeletons just stay.
    expect(() => throwForFailedPayload(new Response('', { status: 500 }))).toThrow('500')
  })

  test('a 404 that is a payload is the not-found page, and is decoded', () => {
    // A subcategory under the wrong category: the pattern's shell answered
    // the document with a 200, the page run for real found no row. The
    // not-found page is what the visitor should see; refusing it left the
    // shell's content on screen with nothing hydrated behind it.
    expect(() =>
      throwForFailedPayload(
        new Response('0:[]', { status: 404, headers: { 'Content-Type': 'text/x-component; charset=utf-8' } }),
      ),
    ).not.toThrow()
    expect(() =>
      throwForFailedPayload(
        new Response('<h1>Not found</h1>', { status: 404, headers: { 'Content-Type': 'text/html' } }),
      ),
    ).toThrow('404')
  })
})

describe('reporting a failure nothing else will', () => {
  test('is announced as well as logged', async () => {
    // An app that wants to replace a stuck skeleton with something honest has
    // no other way to find out.
    const { registerDom } = await import('./dom')
    registerDom()

    const seen: unknown[] = []
    const listener = (e: Event) => seen.push((e as CustomEvent).detail)
    window.addEventListener('rsc-client-error', listener)

    const original = console.error
    const logged: unknown[] = []
    console.error = (...args: unknown[]) => logged.push(args)

    try {
      reportClientFailure('the server could not render this page', new Error('boom'))
    } finally {
      console.error = original
      window.removeEventListener('rsc-client-error', listener)
    }

    expect(seen).toHaveLength(1)
    expect((seen[0] as { scope: string }).scope).toBe('the server could not render this page')
    expect(logged).toHaveLength(1)
  })
})

describe('a refusal raised by another copy of the module', () => {
  // An app's actions are bundled separately from the engine, so each has its
  // own copy of this class. instanceof compares identity across that seam and
  // is false — and the refusal is then reported as a server error, so the form
  // shows "Something went wrong" instead of naming the fields. Everything
  // works and nothing logs, which is why this is pinned rather than trusted.
  test('is still recognised, because the mark is what identifies it', async () => {
    const foreign = new Error('Validation failed') as Error & Record<symbol, unknown>

    foreign.name = 'ActionValidationError'
    ;(foreign as { errors?: unknown }).errors = { name: ['Already taken.'] }
    foreign[Symbol.for('@rsc-kit/core.action-validation')] = true

    expect(isActionValidationError(foreign)).toBe(true)

    const run = createActionClient({ onError: () => 'Something went wrong.' }).handler(async () => {
      throw foreign
    })

    expect(await run()).toEqual({ validationErrors: { name: ['Already taken.'] } })
  })

  test('an ordinary error is still an ordinary error', async () => {
    expect(isActionValidationError(new Error('boom'))).toBe(false)
    expect(isActionValidationError(null)).toBe(false)
    expect(isActionValidationError({ errors: {} })).toBe(false)
  })
})

describe('an action that threw, with no onError', () => {
  // The visitor was told "Something went wrong." and nothing was written
  // anywhere: the error was gone. It is logged now, and the answer is the same.
  test('answers the generic message and logs the error', async () => {
    const failure = new Error('the database is down')
    const logged = spyOn(console, 'error').mockImplementation(() => {})

    try {
      const run = createActionClient().handler(async () => {
        throw failure
      })

      expect(await run()).toEqual({ serverError: 'Something went wrong.' })
      expect(logged).toHaveBeenCalledTimes(1)
      expect(logged.mock.calls[0]).toContain(failure)
    } finally {
      logged.mockRestore()
    }
  })

  test('an onError given is the whole of the handling: nothing else is logged', async () => {
    const logged = spyOn(console, 'error').mockImplementation(() => {})

    try {
      const run = createActionClient({ onError: () => 'Try again.' }).handler(async () => {
        throw new Error('the database is down')
      })

      expect(await run()).toEqual({ serverError: 'Try again.' })
      expect(logged).not.toHaveBeenCalled()
    } finally {
      logged.mockRestore()
    }
  })
})
