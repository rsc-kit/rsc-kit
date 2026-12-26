import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bundleGuides, pagesOf, searchGuides, slugOf, toMarkdown } from '../src/bundleGuides'

const REPO = join(import.meta.dir, '..', '..', '..')
const DOCS = join(REPO, 'docs/src/content/docs')
const MCP = join(REPO, 'packages/mcp')

describe('bundling the guides', () => {
  test('turns frontmatter into a heading and drops the component imports', () => {
    const { entry, body } = toMarkdown(
      '---\ntitle: Forms\ndescription: Submitting things.\n---\nimport CodeFromFile from "@/components/CodeFromFile.astro";\n\nHello.\n',
      REPO,
    )

    expect(entry).toEqual({ title: 'Forms', description: 'Submitting things.' })
    expect(body).toBe('# Forms\n\n> Submitting things.\n\nHello.\n')
  })

  test('inlines the file a CodeFromFile names, cut to its region', () => {
    const { body } = toMarkdown(
      '---\ntitle: T\n---\n<CodeFromFile file="examples/app/src/components/Nav.tsx" region="links" title="src/components/Nav.tsx" />\n',
      REPO,
    )

    expect(body).toContain('```tsx title="src/components/Nav.tsx"')
    expect(body).toContain('satisfies { href: Route')
    expect(body).not.toContain('#region')
    expect(body).not.toContain('CodeFromFile')
  })

  test('writes every guide and an index, with nothing left unexpanded', () => {
    const out = mkdtempSync(join(tmpdir(), 'guides-'))
    const index = bundleGuides(DOCS, out, REPO)

    expect(index.length).toBeGreaterThan(20)
    expect(index.find((g) => g.slug === 'server-actions')?.title).toBeTruthy()
    // The top-level pages are in the same flat list.
    expect(index.find((g) => g.slug === 'coming-from-next')?.title).toBe('Coming from Next.js')
    // Press has a forms guide too, and neither takes the other's place.
    expect(index.find((g) => g.slug === 'press')).toBeTruthy()
    expect(readFileSync(join(out, 'forms.md'), 'utf-8')).not.toBe(readFileSync(join(out, 'press-forms.md'), 'utf-8'))
    expect(new Set(index.map((g) => g.slug)).size).toBe(index.length)

    for (const { slug } of index) {
      const md = readFileSync(join(out, `${slug}.md`), 'utf-8')

      expect(md.startsWith('# ')).toBe(true)
      expect(md).not.toContain('<CodeFromFile')
      expect(md).not.toContain('@/components/')
      expect(md).not.toMatch(/^!\[/m)
    }

    expect(existsSync(join(out, 'index.json'))).toBe(true)
  })
})

describe('no page is left out', () => {
  const docsWith = (...pages: string[]) => {
    const docs = mkdtempSync(join(tmpdir(), 'docs-'))

    for (const page of pages) {
      mkdirSync(join(docs, page, '..'), { recursive: true })
      writeFileSync(join(docs, page), `---\ntitle: ${page}\n---\n\nHello.\n`)
    }

    return docs
  }
  const bundled = (docs: string) =>
    bundleGuides(docs, mkdtempSync(join(tmpdir(), 'guides-')), REPO).map((guide) => guide.slug)

  test('a folder nobody has heard of is bundled, however deep', () => {
    expect(bundled(docsWith('intro.mdx', 'brand-new/first.mdx', 'brand-new/deeper/second.mdx'))).toEqual([
      'first',
      'intro',
      'second',
    ])
  })

  test("an index is its folder's name, and press's pages say press", () => {
    expect(
      bundled(docsWith('hosts/deployment/index.mdx', 'press/index.mdx', 'press/forms.mdx', 'guides/forms.mdx')),
    ).toEqual(['deployment', 'forms', 'press', 'press-forms'])
  })

  test('two pages of one name stop the build, rather than one replacing the other', () => {
    expect(() => bundled(docsWith('guides/secrets.mdx', 'hosts/secrets.mdx'))).toThrow(
      'guides/secrets.mdx and hosts/secrets.mdx would both be the guide "secrets"',
    )
  })

  // What `bun run build` runs, and so what is published: the test above calls
  // the function, and it was the script's own list of folders that was short.
  test('the build itself writes a file for every page on the site', () => {
    const script = readFileSync(join(MCP, 'scripts/bundle-guides.mjs'), 'utf-8')
    const pkg = mkdtempSync(join(REPO, 'packages/.mcp-bundle-'))

    try {
      mkdirSync(join(pkg, 'scripts'))
      writeFileSync(
        join(pkg, 'scripts/bundle-guides.mjs'),
        script.replace('../dist/bundleGuides.js', '../../mcp/src/bundleGuides.ts'),
      )

      const { exitCode, stderr } = Bun.spawnSync(['bun', join(pkg, 'scripts/bundle-guides.mjs')])

      expect(stderr.toString()).toBe('')
      expect(exitCode).toBe(0)

      const missing = pagesOf(DOCS).filter((page) => !existsSync(join(pkg, 'guides', `${slugOf(page)}.md`)))

      expect(missing).toEqual([])
      expect(existsSync(join(pkg, 'guides/press-forms.md'))).toBe(true)
    } finally {
      rmSync(pkg, { recursive: true, force: true })
    }
  })

  test('every guide an agent is told to read is there', () => {
    const slugs = new Set(pagesOf(DOCS).map(slugOf))
    const told = ['recipes.ts', 'index.ts'].flatMap((file) => {
      const source = readFileSync(join(MCP, 'src', file), 'utf-8')

      return [...source.matchAll(/read_guide\((?:\{ slug: )?\\?'([\w/-]+)\\?'/g)].map((match) =>
        match[1]!.split('/').at(-1)!,
      )
    })
    // The admin recipe names Press's pages in a list after read_guide('press').
    const listed = readFileSync(join(MCP, 'src/recipes.ts'), 'utf-8').match(
      /read_guide\('press'\), then ([\w\s,-]+)\./,
    )!

    told.push(...listed[1]!.split(/,\s*/))

    expect(told.length).toBeGreaterThan(20)
    expect(told.filter((slug) => !slugs.has(slug))).toEqual([])
  })
})

describe('searching the guides', () => {
  test('finds the lines and names the guide, once the bundle exists', () => {
    // The bundle is a build output; without it the answer says so rather than
    // pretending the phrase is absent.
    const answer = searchGuides('fieldErrors')

    if (answer.startsWith('No guides are bundled')) return

    expect(answer).toContain('server-actions:')
    expect(answer).toContain('fieldErrors')
    expect(searchGuides('zzz-not-a-thing')).toContain('Nothing in the guides')
    expect(searchGuides('  ')).toContain('Give a word')
  })
})
