import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'

import { preloadChunks, setChunks } from '../../src/js/chunkPreload.js'

/**
 * A component's file that does not arrive. Passed on, the failure unmounts
 * the page; the browser's half is e2e/tests/lost-file.spec.ts.
 */
describe("a client component's chunk", () => {
  const names = ['navigator', 'window', 'sessionStorage', 'localStorage', 'location'] as const
  const before = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  const lost = () => new TypeError('Importing a module script failed.')
  let reloads = 0
  let online = true
  let released = 0
  let documents = 0
  let keepLoading: typeof import('../../src/js/keepLoading.js').keepLoading

  /** Each document has its own runtime, and so its own memory of what it lost. */
  const newDocument = async () => {
    ;({ keepLoading } = await import(`../../src/js/keepLoading.js?document=${++documents}`))
  }
  let logged: ReturnType<typeof spyOn>

  beforeEach(async () => {
    await newDocument()
    reloads = 0
    released = 0
    online = true
    logged = spyOn(console, 'error').mockImplementation(() => {})
    const session = new Map<string, string>()
    const storage = {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => void session.set(key, value),
    }
    const location = { href: 'https://app.test/', reload: () => void reloads++ }
    const values = {
      navigator: {
        get onLine() {
          return online
        },
      },
      window: { location, dispatchEvent: () => true, __rsc_early: { q: [], stop: () => void released++ } },
      sessionStorage: storage,
      localStorage: storage,
      location,
    }

    for (const name of names) {
      Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true })
    }
  })

  afterEach(() => {
    logged.mockRestore()

    for (const name of names) {
      const own = before.get(name)

      if (own) Object.defineProperty(globalThis, name, own)
      else delete (globalThis as Record<string, unknown>)[name]
    }
  })

  /** Fails the first `times`, then arrives. */
  const flaky = (times: number, error = lost) => {
    const load = async () => {
      if (load.asked++ < times) throw error()

      return 'module'
    }

    load.asked = 0

    return load
  }

  test('is asked for again, without loading the document', async () => {
    const load = flaky(2)

    expect(await keepLoading(load, async () => {})).toBe('module')
    expect(load.asked).toBe(3)
    expect(reloads).toBe(0)
  })

  test('loads the document once when it keeps failing, then keeps the error and goes on asking', async () => {
    // The page this loads never hears back: it is going.
    const gone = await Promise.race([
      keepLoading(flaky(99), async () => {}),
      new Promise((resolve) => setTimeout(resolve, 20, 'pending')),
    ])

    expect(gone).toBe('pending')
    expect(reloads).toBe(1)
    expect(JSON.parse(localStorage.getItem('rsc-kit:error')!)).toMatchObject({ recovered: true })

    await newDocument()

    // The page that came back, on the same url within the window.
    expect(await keepLoading(flaky(10), async () => {})).toBe('module')
    expect(reloads).toBe(1)
    expect(localStorage.getItem('rsc-kit:error')).toContain('Importing a module script failed')
    expect(logged).toHaveBeenCalledTimes(1)
    expect(released).toBe(1)
  })

  test('lost with others is one failure: one document, and one error kept', async () => {
    const lose = () => [flaky(6), flaky(6), flaky(6)].map((load) => keepLoading(load, async () => {}))

    lose()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(reloads).toBe(1)
    expect(logged).not.toHaveBeenCalled()

    await newDocument()
    expect(await Promise.all(lose())).toEqual(['module', 'module', 'module'])
    expect(reloads).toBe(1)
    expect(logged).toHaveBeenCalledTimes(1)
  })

  test('loads no document while offline', async () => {
    online = false

    expect(await keepLoading(flaky(20), async () => {})).toBe('module')
    expect(reloads).toBe(0)
  })

  test("that throws as it runs is the app's error, passed on at once", async () => {
    const load = flaky(99, () => new TypeError('undefined is not a function'))

    await expect(keepLoading(load, async () => {})).rejects.toThrow('undefined is not a function')
    expect(load.asked).toBe(1)
  })

  test('is loaded ahead of a tap by the plain import: a failure there is asked once and loads nothing', async () => {
    const load = flaky(99)
    const chunks = { abc: load as () => Promise<unknown> }

    Object.defineProperty(globalThis, 'document', { value: {}, configurable: true, writable: true })

    try {
      setChunks(chunks)
      expect(chunks.abc).not.toBe(load)
      expect(preloadChunks('1:I["abc",[],"Editor",1]\n')).toBe(1)
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(load.asked).toBe(1)
      expect(reloads).toBe(0)
    } finally {
      delete (globalThis as Record<string, unknown>).document
    }
  })
})
