// The app and the server are bundled apart, so the class an app imports and
// the one the engine throws can be two copies of this module. A server
// component checking `instanceof ServerRedirectError` never matched.

import { describe, expect, test } from 'bun:test'
import * as mine from '../../src/js/errors'

describe('an error thrown by another copy of the module', () => {
  test("is an instance of this copy's class, and of no other", async () => {
    // A second copy, as a separately bundled module would be.
    // Built at runtime: the query makes Bun load the module again, and the
    // typechecker has no file by that name to resolve.
    const copy = '../../src/js/errors.ts' + '?another-copy'
    const other = (await import(copy)) as typeof mine

    expect(other.ServerRedirectError).not.toBe(mine.ServerRedirectError)
    expect(new other.ServerRedirectError('/login') instanceof mine.ServerRedirectError).toBe(true)
  })

  test('a plain error is not one, and it is still an Error', () => {
    expect(new Error('Server action redirected to /login') instanceof mine.ServerRedirectError).toBe(false)
    expect(new mine.ServerRedirectError('/login') instanceof Error).toBe(true)
  })
})
