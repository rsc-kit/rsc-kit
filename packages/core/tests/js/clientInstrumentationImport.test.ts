/**
 * How the browser entry imports instrumentation-client.ts: first, so its top
 * level runs before the page hydrates, and its onError named only when the
 * file exports one - a missing member of an import is a bundler warning on
 * every build.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clientInstrumentationImport } from '../../src/vite'

const dirs: string[] = []
const dirWith = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), 'client-instrumentation-'))
  dirs.push(dir)
  for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('instrumentation-client.ts in the browser entry', () => {
  test('no file: the entry is what it was', () => {
    expect(clientInstrumentationImport(dirWith({}))).toBe('')
  })

  test('a file of imports runs, and nothing is read from it', () => {
    const dir = dirWith({ 'instrumentation-client.ts': "import './tracker'\n" })
    const code = clientInstrumentationImport(dir)

    expect(code).toBe(`import ${JSON.stringify(join(dir, 'instrumentation-client.ts'))}\n`)
    expect(code).not.toContain('__rscOnError')
  })

  test('its onError is installed where the runtime reports to', () => {
    const dir = dirWith({ 'instrumentation-client.js': 'export function onError(error, info) {}\n' })
    const code = clientInstrumentationImport(dir)

    expect(code).toContain(
      `import { onError as __onError } from ${JSON.stringify(join(dir, 'instrumentation-client.js'))}`,
    )
    expect(code).toContain('globalThis.__rscOnError = __onError')
  })
})
