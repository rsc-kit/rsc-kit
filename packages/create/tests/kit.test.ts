import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KITS, createFromKit, renamed, resolveKit } from '../src/kit'
import { parseArgs } from '../src/options'

describe('--kit', () => {
  test('is read as the kits’ READMEs write it, and with =', () => {
    // Both READMEs say `bun create rsc-kit my-app --kit js`. Read as a
    // positional, js became the directory and my-app was thrown away.
    expect(parseArgs(['my-app', '--kit', 'js'])).toMatchObject({ dir: 'my-app', kit: 'js' })
    expect(parseArgs(['--kit=go', 'my-app'])).toMatchObject({ dir: 'my-app', kit: 'go' })
  })

  test('names the kits there are, and sends Laravel to its installer', () => {
    expect(resolveKit('js')).toBe(KITS.js!)
    expect(resolveKit('go')).toBe(KITS.go!)
    expect(() => resolveKit('laravel')).toThrow('laravel new my-app --using=rsc-kit/laravel-starter-kit')
    expect(() => resolveKit('rails')).toThrow('--kit must be one of js, go or laravel')
  })

  test('the JavaScript kit is run by whichever runtime ran create', () => {
    // Its setup builds for the runtime it is started with.
    expect(KITS.js!.packageManager(true)).toBe('bun')
    expect(KITS.js!.packageManager(false)).toBe('npm')
  })

  test('the app is named for its directory, in the kit’s own formatting', () => {
    const kit = '{\n    "name": "js-starter-kit",\n    "private": true\n}\n'

    expect(renamed(kit, 'my-app')).toBe('{\n    "name": "my-app",\n    "private": true\n}\n')
  })

  test('refuses a directory with anything in it', async () => {
    // A kit is a whole app: unpacked over existing files, the two mix silently.
    const dir = mkdtempSync(join(tmpdir(), 'kit-'))
    writeFileSync(join(dir, 'keep.txt'), 'mine')

    await expect(
      createFromKit({ dir, name: 'x', kit: KITS.js!, install: false, git: false, invokedByBun: true, log: () => {} }),
    ).rejects.toThrow('is not empty')
  })
})

test('a name Object has is not a kit', () => {
  expect(() => resolveKit('constructor')).toThrow(/--kit must be one of/)
})
