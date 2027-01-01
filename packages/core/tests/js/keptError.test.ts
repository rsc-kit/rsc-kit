import { afterEach, describe, expect, spyOn, test } from 'bun:test'

import { kept, keptRecovered } from '../../src/js/keptError.js'

/**
 * An error that took the page down is said in the console, which is gone by
 * the time anyone looks - a phone inspected after the fact, a visitor who
 * reloaded. The last one stays in the browser's localStorage.
 */
describe('the error that took the page down', () => {
  const stored = new Map<string, string>()
  const original = {
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    location: Object.getOwnPropertyDescriptor(globalThis, 'location'),
  }
  // A DOM another test installed has its own of each; these are defined over it.
  const define = (name: 'localStorage' | 'location', value: unknown) =>
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

  afterEach(() => {
    stored.clear()

    for (const name of ['localStorage', 'location'] as const) {
      const before = original[name]

      if (before) Object.defineProperty(globalThis, name, before)
      else delete (globalThis as Record<string, unknown>)[name]
    }
  })

  test('is logged and kept, with where and when', () => {
    define('localStorage', { setItem: (key: string, value: string) => stored.set(key, value) })
    define('location', { href: 'https://app.test/agent' })
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    const error = new TypeError("undefined is not an object (evaluating 't.title')")

    kept(error, { componentStack: '\n    at a' })

    expect(logged).toHaveBeenCalledWith(error, { componentStack: '\n    at a' })
    const record = JSON.parse(stored.get('rsc-kit:error')!)

    expect(record.url).toBe('https://app.test/agent')
    expect(record.error).toStartWith('TypeError: undefined is not an object')
    expect(typeof record.at).toBe('number')
    logged.mockRestore()
  })

  test('one the page is loaded again for is kept marked, and told to nobody', () => {
    define('localStorage', { setItem: (key: string, value: string) => stored.set(key, value) })
    define('location', { href: 'https://app.test/' })
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    const heard: unknown[] = []

    globalThis.__rscOnError = (error) => heard.push(error)
    keptRecovered(new TypeError('Importing a module script failed.'))
    globalThis.__rscOnError = undefined

    expect(JSON.parse(stored.get('rsc-kit:error')!)).toMatchObject({ url: 'https://app.test/', recovered: true })
    expect(heard).toEqual([])
    expect(logged).not.toHaveBeenCalled()
    logged.mockRestore()
  })

  test("Safari's stack, which leaves the message out, is kept under it", () => {
    define('localStorage', { setItem: (key: string, value: string) => stored.set(key, value) })
    define('location', { href: 'https://app.test/' })
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    const error = new TypeError('Load failed')

    error.stack = 'a@https://app.test/index.js:1:2'
    kept(error, null)

    expect(JSON.parse(stored.get('rsc-kit:error')!).error).toBe(
      'TypeError: Load failed\na@https://app.test/index.js:1:2',
    )
    logged.mockRestore()
  })

  test('a thrown string is kept as it was, and a browser with no storage still logs it', () => {
    define('location', { href: 'https://app.test/' })
    define('localStorage', undefined)
    const logged = spyOn(console, 'error').mockImplementation(() => {})

    expect(() => kept('plain', null)).not.toThrow()
    expect(logged).toHaveBeenCalledTimes(1)

    define('localStorage', { setItem: (key: string, value: string) => stored.set(key, value) })
    kept('plain', null)
    expect(JSON.parse(stored.get('rsc-kit:error')!).error).toBe('plain')
    logged.mockRestore()
  })

  // React hands an error it handled at the root to nothing but the root's
  // handlers: an error tracker on window.onerror never hears of it.
  test("instrumentation-client.ts's onError is handed the error and the record", () => {
    define('location', { href: 'https://app.test/agent' })
    define('localStorage', undefined)
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    const reported: unknown[][] = []
    globalThis.__rscOnError = (...args) => reported.push(args)
    const error = new Error('boom')

    try {
      kept(error, null)
    } finally {
      delete globalThis.__rscOnError
      logged.mockRestore()
    }

    expect(reported).toHaveLength(1)
    expect(reported[0]![0]).toBe(error)
    expect(reported[0]![1]).toMatchObject({
      url: 'https://app.test/agent',
      error: expect.stringContaining('Error: boom'),
    })
  })
})
