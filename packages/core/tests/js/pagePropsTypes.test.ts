import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import { typecheckProject } from '../../src/vite.js'

/**
 * Every page held to the props the engine renders it with.
 *
 * A page with no searchParams export is handed Promise<URLSearchParams>. One
 * that typed it Promise<{ error?: string }> destructured undefined on every
 * request and tsc said nothing, because nothing compared the two. The build
 * writes .rsc-kit/rsc-pages.ts to compare them, and these run the real
 * typechecker over a real app - under skipLibCheck, which skips every error
 * in a .d.ts and is why the check is a .ts.
 */

const packageRoot = join(import.meta.dir, '../..')
const roots: string[] = []
let declarations = ''

// The package as an app installs it: declarations, which skipLibCheck skips -
// so a check that lived in one would pass here exactly as it passed there.
beforeAll(() => {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })
  declarations = mkdtempSync(join(packageRoot, '.tmp', 'page-props-dts-'))
  roots.push(declarations)

  const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin', 'tsc')

  writeFileSync(
    join(declarations, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        declaration: true,
        emitDeclarationOnly: true,
        skipLibCheck: true,
        strict: true,
        target: 'ESNext',
        module: 'ESNext',
        moduleResolution: 'bundler',
        types: ['bun'],
        outDir: declarations,
        rootDir: join(packageRoot, 'src'),
      },
      files: [join(packageRoot, 'src/routes.ts'), join(packageRoot, 'src/routeSchema.ts')],
    }),
  )

  const built = spawnSync(process.execPath, [tsc, '-p', join(declarations, 'tsconfig.json')], { encoding: 'utf-8' })

  if (built.status !== 0) throw new Error(built.stdout + built.stderr)
}, 60_000)

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

// The shape most apps have: strict, skipLibCheck, the generated folder
// included.
const tsconfigFor = () =>
  JSON.stringify({
    compilerOptions: {
      target: 'ESNext',
      module: 'ESNext',
      moduleResolution: 'bundler',
      jsx: 'react-jsx',
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      verbatimModuleSyntax: true,
      isolatedModules: true,
      moduleDetection: 'force',
      noUncheckedIndexedAccess: true,
      types: ['bun'],
      paths: {
        '@rsc-kit/core/routes': [join(declarations, 'routes.d.ts')],
        '@rsc-kit/core/route-schema': [join(declarations, 'routeSchema.d.ts')],
      },
    },
    include: ['src/**/*', '.rsc-kit/**/*'],
  })

async function check(pages: Record<string, string>): Promise<{ ok: boolean; output: string; root: string }> {
  const root = mkdtempSync(join(packageRoot, '.tmp', 'page-props-'))

  roots.push(root)

  for (const [path, body] of Object.entries({ 'tsconfig.json': tsconfigFor(), 'package.json': '{}', ...pages })) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), body)
  }

  const { rscKit } = await import('../../src/vite')
  const plugin = (rscKit({ projectRoot: root } as never) as any[]).find((p) => p.name === 'rsc-kit')

  await plugin.config({}, { command: 'build', mode: 'production' })

  const outcome = typecheckProject(root)

  if (!outcome.ran) throw new Error('the typecheck did not run: ' + outcome.because)

  return { ok: outcome.ok, output: outcome.ok ? '' : outcome.output, root }
}

describe("a page's props, checked against what it receives", () => {
  test('a query typed as an object with no schema behind it fails, naming the page and what it receives', async () => {
    const { ok, output, root } = await check({
      'src/app/(auth)/login/page.tsx': `
        export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
          const { error } = await searchParams
          return <p>{error}</p>
        }
      `,
    })

    expect(ok).toBe(false)
    expect(output).toContain('.rsc-kit/rsc-pages.ts')
    expect(output).toContain(
      "src/app/(auth)/login/page.tsx receives { params: Promise<{}>; searchParams: Promise<URLSearchParams> }, which its props do not accept. Read the query with (await searchParams).get('name'), or export a searchParams schema to be handed an object.",
    )
    // The one error: the page's own file is fine as far as tsc can tell.
    expect(
      output
        .trim()
        .split('\n')
        .filter((line) => line.includes('error TS')),
    ).toHaveLength(1)
    expect(readFileSync(join(root, '.rsc-kit', 'rsc-pages.ts'), 'utf-8')).toContain(
      'typeof import("../src/app/(auth)/login/page")',
    )
  }, 60_000)

  test('so does a param the url does not have, and a required prop nobody passes', async () => {
    const { ok, output } = await check({
      'src/app/posts/[slug]/page.tsx': `
        export default async function Post({ params }: { params: Promise<{ id: string }> }) {
          return <p>{(await params).id}</p>
        }
      `,
      'src/app/about/page.tsx': `
        export default function About({ title }: { title: string }) {
          return <p>{title}</p>
        }
      `,
    })

    expect(ok).toBe(false)
    expect(output).toContain(
      'src/app/posts/[slug]/page.tsx receives { params: Promise<{ slug: string }>; searchParams: Promise<URLSearchParams> }',
    )
    expect(output).toContain('src/app/about/page.tsx receives')
  }, 60_000)

  test('every shape the engine does pass compiles', async () => {
    const { ok, output } = await check({
      // No props at all.
      'src/app/page.tsx': 'export default function Home() { return null }\n',
      'src/app/layout.tsx':
        'export default function Root({ children }: { children: React.ReactNode }) { return <html><body>{children}</body></html> }\n',
      // The query as it arrives.
      'src/app/(auth)/login/page.tsx': `
        export default async function Login({ searchParams }: { searchParams: Promise<URLSearchParams> }) {
          return <p>{(await searchParams).get('error')}</p>
        }
      `,
      // PageProps with no schemas.
      'src/app/search/page.tsx': `
        import type { PageProps } from '@rsc-kit/core/route-schema'
        export default async function Search({ searchParams }: PageProps) {
          return <p>{(await searchParams).get('q')}</p>
        }
      `,
      // Only params, typed by the segment, and by Record.
      'src/app/[locale]/page.tsx': `
        export default async function Home({ params }: { params: Promise<{ locale: 'en' | 'fr' }> }) {
          return <p>{(await params).locale}</p>
        }
      `,
      'src/app/posts/[slug]/page.tsx': `
        export default async function Post({ params }: { params: Promise<{ slug: string }> }) {
          return <p>{(await params).slug}</p>
        }
      `,
      'src/app/docs/[...path]/page.tsx': `
        export default async function Doc(props: { params: Promise<Record<string, string>> }) {
          return <p>{(await props.params).path}</p>
        }
      `,
      // Schemas, through PageProps and written out.
      'src/app/orders/[id]/page.tsx': `
        import type { PageProps } from '@rsc-kit/core/route-schema'
        import type { StandardSchemaV1 } from '@rsc-kit/core/route-schema'
        export declare const params: StandardSchemaV1<unknown, { id: number }>
        export declare const searchParams: StandardSchemaV1<unknown, { tab?: 'items' | 'notes' }>
        export default async function Order({ params: p, searchParams: s }: PageProps<typeof params, typeof searchParams>) {
          const { id } = await p
          const { tab } = await s
          return <p>{id}{tab}</p>
        }
      `,
      'src/app/inbox/page.tsx': `
        import type { StandardSchemaV1 } from '@rsc-kit/core/route-schema'
        export declare const searchParams: StandardSchemaV1<unknown, { error?: string }>
        export default async function Inbox({ searchParams: s }: { searchParams: Promise<{ error?: string }> }) {
          return <p>{(await s).error}</p>
        }
      `,
      // A plain arrow, an any, and a page that is not a function at all.
      'src/app/a/page.tsx': 'const A = () => null\nexport default A\n',
      'src/app/b/page.tsx': 'export default function B(props: any) { return props }\n',
    })

    expect(output).toBe('')
    expect(ok).toBe(true)
  }, 60_000)

  test('a schema the page did export is what it is held to', async () => {
    const { ok, output } = await check({
      'src/app/inbox/page.tsx': `
        import type { StandardSchemaV1 } from '@rsc-kit/core/route-schema'
        export declare const searchParams: StandardSchemaV1<unknown, { error?: string }>
        export default async function Inbox({ searchParams: s }: { searchParams: Promise<URLSearchParams> }) {
          return <p>{(await s).get('error')}</p>
        }
      `,
    })

    expect(ok).toBe(false)
    expect(output).toContain("searchParams: Promise<its searchParams schema's output>")
  }, 60_000)
})

describe('a page whose default export is typed by a redirect to its own url', () => {
  const files = {
    // press's panel, in small: the page's component is a member of a value whose type
    // comes from a function that only redirects, so its return type is redirect()'s own.
    'src/panel.ts': `import type { Route, SearchFor } from '@rsc-kit/core/routes'
declare function redirect<H extends Route>(to: H, ...rest: {} extends SearchFor<H> ? [] : [SearchFor<H>]): never
function define<R>(source: { create: (title: string) => Promise<R> }) {
  return { source, Index: (_: { params: Promise<{ resource: string }> }) => null }
}
export const panel = define({ create: async (title) => redirect(\`/admin/\${title.length}\` as const) })
`,
    'src/app/admin/[resource]/page.tsx': `import { panel } from '../../../panel'
import { schema } from '../../../schema'
export const searchParams = schema
export default panel.Index
`,
    'src/schema.ts': `export const schema = null as unknown as {
  '~standard': { version: 1; vendor: 'x'; validate: (v: unknown) => { value: { page?: number } }; types?: { input: { page?: unknown }; output: { page?: number } } }
}
`,
  }

  test('typechecks: its schema is read without the default export', async () => {
    const { ok, output } = await check(files)

    expect(output).toBe('')
    expect(ok).toBe(true)
  })

  test('and a link to it is still held to the schema', async () => {
    const { ok, output } = await check({
      ...files,
      'src/link.ts': `import type { SearchFor } from '@rsc-kit/core/routes'
export const good: SearchFor<'/admin/pages'> = { page: 2 }
export const bad: SearchFor<'/admin/pages'> = { page: 'two' }
`,
    })

    expect(ok).toBe(false)
    expect(output).toContain('src/link.ts')
    expect(output).toMatch(/TS2322/)
    expect(output).not.toMatch(/TS2303/)
  })
})
