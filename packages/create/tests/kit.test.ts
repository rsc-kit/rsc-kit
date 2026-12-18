import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KITS, createFromKit, latestRelease, renamed, resolveKit } from '../src/kit'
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

describe('the kit downloaded', () => {
  test('downloads the latest release, read from the redirect, never main', async () => {
    const asked: string[] = []
    const fetcher = (async (url: string) => {
      asked.push(String(url))

      return new Response(null, {
        status: 302,
        headers: { location: 'https://github.com/rsc-kit/js-starter-kit/releases/tag/v0.2.0' },
      })
    }) as unknown as typeof fetch

    expect(await latestRelease('rsc-kit/js-starter-kit', fetcher)).toBe('v0.2.0')
    expect(asked).toEqual(['https://github.com/rsc-kit/js-starter-kit/releases/latest'])
  })

  test('refuses a kit with no release rather than taking main', async () => {
    // GitHub answers a repository without one with a 404, not a redirect.
    const none = (async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch

    await expect(latestRelease('rsc-kit/js-starter-kit', none)).rejects.toThrow(
      'Could not find a release of rsc-kit/js-starter-kit: 404',
    )
  })

  test('asks codeload for the tag', async () => {
    const asked: string[] = []
    const fetcher = (async (url: string) => {
      asked.push(String(url))

      return String(url).endsWith('/latest')
        ? new Response(null, {
            status: 302,
            headers: { location: 'https://github.com/rsc-kit/go-starter-kit/releases/tag/v0.3.1' },
          })
        : new Response('gone', { status: 404 })
    }) as unknown as typeof fetch
    const dir = join(mkdtempSync(join(tmpdir(), 'kit-')), 'app')

    await expect(
      createFromKit({
        dir,
        name: 'x',
        kit: KITS.go!,
        install: false,
        git: false,
        invokedByBun: true,
        log: () => {},
        fetch: fetcher,
      }),
    ).rejects.toThrow('404')
    expect(asked[1]).toBe('https://codeload.github.com/rsc-kit/go-starter-kit/tar.gz/refs/tags/v0.3.1')
  })
})
