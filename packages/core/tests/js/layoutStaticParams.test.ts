// A layout's generateStaticParams lists the values of its own segments for
// every page beneath it, as in Next. Without it an app under app/[locale]
// had to repeat the locales in every page, and a page that forgot failed the
// build: its layout awaits the locale above every boundary, and the route
// listed no value to store a page with.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { listsItsUrls } from '../../src/vite'

const root = mkdtempSync(join(tmpdir(), 'layout-params-'))

afterAll(() => rmSync(root, { recursive: true, force: true }))

const LISTS = 'export function generateStaticParams() { return [] }\n'
const NOTHING = 'export default function X() { return null }\n'

function tree(files: Record<string, string>): (name: string) => string {
  for (const [name, source] of Object.entries(files)) {
    const file = join(root, name + '.tsx')

    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, source)
  }

  return (name) => join(root, name + '.tsx')
}

describe('a route lists its urls', () => {
  const file = tree({
    'app/layout': NOTHING,
    'app/[locale]/layout': LISTS,
    'app/[locale]/about/page': NOTHING,
    'app/[locale]/posts/[slug]/page': NOTHING,
    'app/[locale]/notes/[id]/page': LISTS,
    'app/shop/[sku]/page': NOTHING,
  })

  test('when a layout above names every param it has', () => {
    expect(listsItsUrls('app/[locale]/about/page', ['app/layout', 'app/[locale]/layout'], file)).toBe(true)
  })

  test('not when a param below the layout is named by nobody', () => {
    // The layout lists locales; nothing lists the slugs.
    expect(listsItsUrls('app/[locale]/posts/[slug]/page', ['app/layout', 'app/[locale]/layout'], file)).toBe(false)
  })

  test('when the page lists them itself, as before', () => {
    expect(listsItsUrls('app/[locale]/notes/[id]/page', ['app/layout', 'app/[locale]/layout'], file)).toBe(true)
  })

  test('not when nothing lists anything', () => {
    expect(listsItsUrls('app/shop/[sku]/page', ['app/layout'], file)).toBe(false)
  })
})
