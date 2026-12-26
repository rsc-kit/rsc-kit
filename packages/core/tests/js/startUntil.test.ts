/** The boot script's import of the runtime, asked for again when its file does not arrive. */

import { registerDom } from './dom'

registerDom()

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { startUntil } from '../../src/js/startUntil'

const LOST = 'Failed to fetch dynamically imported module: /assets/index-abc.js'

let waits: number[]
let documents: number
let online: boolean
let navigation: string

/** Run the script with an import() that fails this many times, and every wait passed at once. */
async function run(failures: number, message = LOST) {
  let asked = 0
  const thrown: unknown[] = []
  const load = () => {
    if (asked++ >= failures) return Promise.resolve()

    const failed = Promise.reject(new Error(message))
    // What the script rethrows would be an unhandled rejection in the page.
    const real = failed.catch.bind(failed)

    failed.catch = ((handler: (e: unknown) => unknown) => real(handler).catch((e: unknown) => thrown.push(e))) as never

    return failed
  }
  const script = startUntil('import("/assets/index-abc.js")').replace('import("/assets/index-abc.js")', 'load()')

  new Function('load', 'setTimeout', 'location', 'performance', 'navigator', script)(
    load,
    (fn: (n: number) => void, ms: number, n: number) => {
      waits.push(ms)
      if (waits.length < 10) queueMicrotask(() => fn(n))
    },
    { reload: () => void documents++ },
    { getEntriesByType: () => [{ type: navigation }] },
    {
      get onLine() {
        return online
      },
    },
  )
  await new Promise((resolve) => setTimeout(resolve, 5))

  return { asked, thrown }
}

beforeEach(() => {
  waits = []
  documents = 0
  online = true
  navigation = 'navigate'
})

afterEach(() => {
  document.body.innerHTML = ''
})

test('a file that comes is asked for once', async () => {
  expect((await run(0)).asked).toBe(1)
})

test('a file that comes on the third try costs no document load', async () => {
  expect((await run(2)).asked).toBe(3)
  expect(waits).toEqual([300, 600])
  expect(documents).toBe(0)
})

test('one that does not is asked for with a new document, once', async () => {
  expect((await run(99)).asked).toBe(3)
  expect(documents).toBe(1)
})

test('and slowly from then on, in the document loaded for it', async () => {
  navigation = 'reload'
  await run(99)
  expect(documents).toBe(0)
  expect(waits.slice(0, 4)).toEqual([300, 600, 5000, 5000])
})

test('nothing typed is lost to it', async () => {
  const field = document.createElement('input')

  document.body.append(field)
  field.value = 'half a message'
  await run(99)
  expect(documents).toBe(0)
})

test('offline, there is no document to load', async () => {
  online = false
  await run(99)
  expect(documents).toBe(0)
  expect(waits.every((ms) => ms === 300)).toBe(true)
})

test("an error of the app's own as it starts is not a lost file", async () => {
  const { asked, thrown } = await run(99, 'DATABASE_URL is not set')

  expect(asked).toBe(1)
  expect(thrown).toHaveLength(1)
  expect(documents).toBe(0)
})

test('what is not one import is left as it is', () => {
  expect(startUntil('import("/a.js"); more()')).toBe('import("/a.js"); more()')
})
