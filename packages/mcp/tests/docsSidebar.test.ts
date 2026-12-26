// The docs sidebar lists the guides by hand, grouped by when a reader needs
// them. A list by hand forgets: a guide added without a line here exists and
// is linked from nowhere a reader browses. This holds it to the directories:
// the framework's guides, and Press's.

import { expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const DOCS = join(import.meta.dir, '../../../docs')

test.each(['guides', 'press'])('every page of /%s is in the sidebar exactly once, and nothing else is', (section) => {
  const config = readFileSync(join(DOCS, 'astro.config.ts'), 'utf-8')
  const listed = [...config.matchAll(new RegExp(`link: ['"]/${section}(?:/([^'"]+))?['"]`, 'g'))].map(
    (m) => m[1] ?? 'index',
  )
  const pages = readdirSync(join(DOCS, 'src/content/docs', section))
    .filter((f) => f.endsWith('.mdx'))
    .map((f) => f.replace(/\.mdx$/, ''))

  expect(
    listed.filter((slug, i) => listed.indexOf(slug) !== i),
    'listed twice',
  ).toEqual([])
  expect(
    pages.filter((page) => !listed.includes(page)),
    'pages missing from the sidebar',
  ).toEqual([])
  expect(
    listed.filter((page) => !pages.includes(page)),
    'sidebar links to no page',
  ).toEqual([])
})
