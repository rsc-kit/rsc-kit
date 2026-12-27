/**
 * instrumentation.ts that does not load, in dev.
 *
 * The terminal had a stack trace under a banner saying `ready`, and it read
 * as a server that had crashed. The generated module says what failed and
 * that the server is still there - after the trace, which is printed by
 * whoever imported it, so the error has to reach them as well.
 */
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { devInstrumentation } from '../../src/vite'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rsc-dev-instrumentation-'))
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Writes instrumentation.ts and what dev imports in its place, and imports that. */
function load(source: string, hooks: { hasRegister: boolean; hasShutdown: boolean }): Promise<Record<string, unknown>> {
  const file = join(dir, 'instrumentation.ts')
  const dev = join(dir, 'instrumentation.dev.ts')

  writeFileSync(file, source)
  writeFileSync(dev, devInstrumentation({ file, ...hooks }, 'src/instrumentation.ts'))

  return import(dev)
}

test('names what failed after the error itself, and says the server is up', async () => {
  const printed: string[] = []
  const error = spyOn(console, 'error').mockImplementation((line: unknown) => void printed.push(String(line)))

  try {
    await load(`throw new Error('DATABASE_URL is missing')`, { hasRegister: false, hasShutdown: false }).then(
      () => printed.push('loaded'),
      (thrown: Error) => printed.push('thrown: ' + thrown.message),
    )
    while (printed.length < 3) await Bun.sleep(5)
  } finally {
    error.mockRestore()
  }

  expect(printed[0]).toBe('thrown: DATABASE_URL is missing')
  expect(printed[1]).toBe('\n[rsc-kit] src/instrumentation.ts did not load: DATABASE_URL is missing')
  expect(printed[2]).toContain('still running')
})

test('hands on the hooks the file exports, and only those', async () => {
  const loaded = await load('export function register() { return 1 }', { hasRegister: true, hasShutdown: false })

  expect(Object.keys(loaded)).toEqual(['register'])
  expect((loaded.register as () => number)()).toBe(1)
})

test('a file of imports alone', async () => {
  expect(Object.keys(await load('export {}', { hasRegister: false, hasShutdown: false }))).toEqual([])
})
