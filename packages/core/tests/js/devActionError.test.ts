import { describe, expect, test } from 'bun:test'
import { devActionError, devActionErrorResponse, isActionCall } from '../../src/devActionError'

describe('a failed action, described for the browser in development', () => {
  test('carries the message and the stack', () => {
    const failure = new TypeError('x is undefined')
    const described = devActionError(failure)

    expect(described.message).toBe('x is undefined')
    expect(described.stack).toBe(failure.stack!)
  })

  test("is marked, so a proxy's own 500 is not read as one; and only for an action", async () => {
    const response = devActionErrorResponse(new Error('boom'))

    expect(response.status).toBe(500)
    expect(response.headers.get('X-RSC-Dev-Error')).toBe('1')
    expect(((await response.json()) as { message: string }).message).toBe('boom')

    expect(
      isActionCall(new Request('http://a.test/page', { method: 'POST', headers: { 'X-RSC-Action': 'abc' } })),
    ).toBe(true)
    expect(isActionCall(new Request('http://a.test/page'))).toBe(false)
  })
})
