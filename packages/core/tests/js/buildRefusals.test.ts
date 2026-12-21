/**
 * Two builds that used to finish and serve nothing, named before they do.
 *
 * A build with no nitro() wrote bundles and no server: rscKit() hands its
 * server handler to Nitro, so there was nothing to run and nothing said so.
 * And a stylesheet importing Tailwind with no @source over the app's tree
 * left every class a server component uses out of the CSS - tailwind.test.ts
 * pins that trap; this pins that it is pointed out.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { missingNitroMessage } from '../../src/vite'
import { declaredSources, tailwindSourceWarnings } from '../../src/tailwindSource'

describe('a build with no nitro()', () => {
  const saved = process.env.RSC_WITHOUT_NITRO

  afterEach(() => {
    if (saved === undefined) delete process.env.RSC_WITHOUT_NITRO
    else process.env.RSC_WITHOUT_NITRO = saved
  })

  test('is refused, with the plugin line to add', () => {
    delete process.env.RSC_WITHOUT_NITRO

    const message = missingNitroMessage([{ name: 'rsc' }, { name: 'vite:react-babel' }])

    expect(message).toContain('no nitro() plugin')
    expect(message).toContain("import { nitro } from 'nitro/vite'")
  })

  test('goes ahead with Nitro in the config', () => {
    delete process.env.RSC_WITHOUT_NITRO

    expect(missingNitroMessage([{ name: 'nitro:main' }, { name: 'rsc' }])).toBeNull()
  })

  test('goes ahead for an export, which is files and has no server to build', () => {
    delete process.env.RSC_WITHOUT_NITRO

    expect(missingNitroMessage([{ name: 'rsc' }], 'export')).toBeNull()
    expect(missingNitroMessage([{ name: 'rsc' }], 'server')).toContain('no nitro() plugin')
  })

  test("goes ahead for the engine's own fixtures, which say so", () => {
    process.env.RSC_WITHOUT_NITRO = '1'

    expect(missingNitroMessage([{ name: 'rsc' }])).toBeNull()
  })
})

describe('a stylesheet importing Tailwind', () => {
  let root: string
  const made: string[] = []

  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  const project = (css: Record<string, string>) => {
    root = mkdtempSync(join(tmpdir(), 'rsc-tw-source-'))
    made.push(root)
    mkdirSync(join(root, 'src/app'), { recursive: true })

    for (const [file, contents] of Object.entries(css)) {
      mkdirSync(join(root, file, '..'), { recursive: true })
      writeFileSync(join(root, file), contents)
    }

    return tailwindSourceWarnings(join(root, 'src'), join(root, 'src/app'), root)
  }

  test('with no @source is pointed at the line to add', () => {
    const [warning, ...rest] = project({ 'src/app/styles.css': "@import 'tailwindcss';\n" })

    expect(rest).toEqual([])
    expect(warning).toContain('src/app/styles.css imports Tailwind with no @source covering src/app')
    expect(warning).toContain("@source '../';")
  })

  test('beside the source directory, not above it, is pointed at it', () => {
    root = mkdtempSync(join(tmpdir(), 'rsc-tw-source-'))
    made.push(root)
    mkdirSync(join(root, 'resources/js/app'), { recursive: true })
    mkdirSync(join(root, 'resources/css'), { recursive: true })
    writeFileSync(join(root, 'resources/css/app.css'), '@import "tailwindcss";\n')

    const [warning] = tailwindSourceWarnings(join(root, 'resources/js'), join(root, 'resources/js/app'), root)

    expect(warning).toContain("@source '../js/';")
  })

  test('says nothing when an @source, a glob or source() covers the app', () => {
    expect(project({ 'src/app/styles.css': "@import 'tailwindcss';\n@source '../';\n" })).toEqual([])
    expect(project({ 'src/styles.css': '@import \'tailwindcss\';\n@source "./app/**/*.tsx";\n' })).toEqual([])
    expect(project({ 'src/styles.css': "@import 'tailwindcss' source('.');\n" })).toEqual([])
  })

  test('is still pointed out when its only @source is somewhere else', () => {
    expect(project({ 'src/styles.css': "@import 'tailwindcss';\n@source '../node_modules/ui';\n" })).toHaveLength(1)
  })

  test("says nothing when the stylesheet importing it carries the @source, as init's styles.css does", () => {
    expect(
      project({
        'src/app/styles.css': "@import '../../resources/css/app.css';\n@source '../';\n",
        'resources/css/app.css': "@import 'tailwindcss';\n",
      }),
    ).toEqual([])
  })

  test('says nothing about a stylesheet that does not import Tailwind', () => {
    expect(project({ 'src/app/plain.css': 'body { margin: 0 }\n' })).toEqual([])
  })

  test('an exclusion is not a source', () => {
    expect(declaredSources("@source not '../';\n@source inline('underline');\n", '/a/b')).toEqual([])
  })
})
