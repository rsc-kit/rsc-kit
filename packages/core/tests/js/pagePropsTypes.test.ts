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
        jsx: 'react-jsx',
        target: 'ESNext',
        module: 'ESNext',
        moduleResolution: 'bundler',
        types: ['bun'],
        outDir: declarations,
        rootDir: join(packageRoot, 'src'),
      },
      files: ['src/routes.ts', 'src/routeSchema.ts', 'src/js/section.tsx'].map((file) => join(packageRoot, file)),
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
        '@rsc-kit/core/section': [join(declarations, 'js/section.d.ts')],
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
        import type { StandardSchemaV1 } from '@rsc-kit/core/route-schema'
        export declare const params: StandardSchemaV1<unknown, { id: number }>
        export declare const searchParams: StandardSchemaV1<unknown, { tab?: 'items' | 'notes' }>
        export default async function Order({ params: p, searchParams: s }: PageProps<'/orders/[id]'>) {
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

describe('PageProps by route, with nothing imported', () => {
  const schema = (output: string) => `import('@rsc-kit/core/route-schema').StandardSchemaV1<unknown, ${output}>`
  // Exact, so an `any` does not pass for the type.
  const helpers = {
    'src/is.ts': `export type Is<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
export const is = <T extends true>(): T | void => {}
`,
  }

  test('gives a page its own schemas, its segments, and the query as it arrives without one', async () => {
    const { ok, output } = await check({
      ...helpers,
      'src/app/(auth)/login/page.tsx': `
        import { is, type Is } from '../../../is'
        export declare const searchParams: ${schema('{ error?: string }')}
        export default async function Login({ searchParams }: PageProps<'/login'>) {
          const query = await searchParams
          is<Is<typeof query, { error?: string }>>()
          return <p>{query.error}</p>
        }
      `,
      'src/app/orders/[id]/page.tsx': `
        import { is, type Is } from '../../../is'
        declare const id: ${schema('{ id: number }')}
        export { id as params }
        export default async function Order({ params, searchParams }: PageProps<'/orders/[id]'>) {
          const given = await params
          const query = await searchParams
          is<Is<typeof given, { id: number }>>()
          is<Is<typeof query, URLSearchParams>>()
          return <p>{given.id}</p>
        }
      `,
      'src/app/c/[category]/[...rest]/page.tsx': `
        import { is, type Is } from '../../../../is'
        export default async function Category({ params }: PageProps<'/c/[category]/[...rest]'>) {
          const given = await params
          is<Is<keyof typeof given, 'category' | 'rest'>>()
          return <p>{given.category}{given.rest}</p>
        }
      `,
      // Read through export *, where the source does not say.
      'src/schemas.ts': `export declare const params: ${schema('{ slug: "a" | "b" }')}\n`,
      'src/app/posts/[slug]/page.tsx': `
        import { is, type Is } from '../../../is'
        export * from '../../../schemas'
        export default async function Post({ params, searchParams }: PageProps<'/posts/[slug]'>) {
          const given = await params
          const query = await searchParams
          is<Is<typeof given, { slug: 'a' | 'b' }>>()
          is<Is<typeof query, URLSearchParams>>()
          return <p>{given.slug}</p>
        }
      `,
      // An app's own PageProps is the one it gets.
      'src/app/own/page.tsx': `
        type PageProps = { params: Promise<{}> }
        export default function Own(_: PageProps) { return null }
      `,
    })

    expect(output).toBe('')
    expect(ok).toBe(true)
  }, 60_000)

  test('PageRefreshOn reads the same schemas, awaited', async () => {
    const { ok, output } = await check({
      ...helpers,
      'src/app/orders/[id]/page.tsx': `
        import type { PageRefreshOn } from '@rsc-kit/core/section'
        import { is, type Is } from '../../../is'
        export declare const params: ${schema('{ id: number }')}
        export const refreshOn: PageRefreshOn<'/orders/[id]'> = ({ params }) => {
          is<Is<typeof params, { id: number }>>()
          return ['order:' + params.id]
        }
        export default function Order() { return null }
      `,
    })

    expect(output).toBe('')
    expect(ok).toBe(true)
  }, 60_000)

  test('refuses a route the app does not have, and a page named as another', async () => {
    const { ok, output } = await check({
      'src/app/login/page.tsx': "export default function Login(_: PageProps<'/logn'>) { return null }\n",
      'src/app/posts/[slug]/page.tsx': 'export default function Post() { return null }\n',
      'src/app/orders/[id]/page.tsx': "export default function Order(_: PageProps<'/posts/[slug]'>) { return null }\n",
    })

    expect(ok).toBe(false)
    expect(output).toMatch(/src\/app\/login\/page\.tsx.*error TS2344: Type '"\/logn"'/)
    expect(output).toContain('src/app/orders/[id]/page.tsx receives { params: Promise<{ id: string }>')
  }, 60_000)
})

describe("a layout's props, checked against what it receives", () => {
  test('a prop nobody passes, a deeper param and a query fail, naming the layout and what it receives', async () => {
    const { ok, output } = await check({
      'src/app/teams/[team]/layout.tsx': `
        export default async function Team({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
          return <>{(await params).id}{children}</>
        }
      `,
      'src/app/teams/[team]/[id]/page.tsx': 'export default function Item() { return null }\n',
      'src/app/about/layout.tsx': `
        export default function About({ children }: { children: React.ReactNode; searchParams: Promise<URLSearchParams> }) {
          return children
        }
      `,
      'src/app/about/page.tsx': 'export default function About() { return null }\n',
    })

    expect(ok).toBe(false)
    expect(output).toContain(
      'src/app/teams/[team]/layout.tsx receives { children: ReactNode; params: Promise<{ team: string }> }, which its props do not accept.',
    )
    expect(output).toContain('src/app/about/layout.tsx receives { children: ReactNode; params: Promise<{}> }')
    expect(output.split('\n').filter((line) => line.includes('error TS'))).toHaveLength(2)
  }, 60_000)

  test('LayoutProps by route gives children, its params and its slots, and every ordinary shape compiles', async () => {
    const { ok, output } = await check({
      'src/is.ts': `export type Is<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
export const is = <T extends true>(): T | void => {}
`,
      'src/app/layout.tsx':
        'export default function Root({ children, modal }: { children: Readonly<React.ReactNode>; modal?: React.ReactNode }) { return <html><body>{children}{modal}</body></html> }\n',
      'src/app/@modal/default.tsx': 'export default function None() { return null }\n',
      'src/app/page.tsx': 'export default function Home() { return null }\n',
      'src/app/teams/[team]/layout.tsx': `
        import { is, type Is } from '../../../is'
        export default async function Team({ children, params, activity }: LayoutProps<'/teams/[team]'>) {
          const given = await params
          is<Is<keyof typeof given, 'team'>>()
          is<Is<typeof given.team, string>>()
          is<Is<typeof activity, React.ReactNode>>()
          return <>{children}{activity}</>
        }
      `,
      'src/app/teams/[team]/@activity/default.tsx': 'export default function Activity() { return null }\n',
      'src/app/teams/[team]/page.tsx': 'export default function Team() { return null }\n',
      // In a group, with no page of its own, and with nothing named.
      'src/app/(shop)/layout.tsx': 'export default function Shop({ children }: LayoutProps) { return children }\n',
      'src/app/(shop)/cart/layout.tsx':
        "export default function Cart({ children }: LayoutProps<'/cart'>) { return children }\n",
      'src/app/(shop)/cart/items/page.tsx': 'export default function Items() { return null }\n',
      'src/app/(blog)/layout.tsx':
        'export default function Blog({ children }: React.PropsWithChildren) { return children }\n',
      'src/app/(blog)/blog/page.tsx': 'export default function Posts() { return null }\n',
      'src/app/plain/layout.tsx': 'export default function Plain() { return null }\n',
      'src/app/plain/page.tsx': 'export default function Page() { return null }\n',
    })

    expect(output).toBe('')
    expect(ok).toBe(true)
  }, 60_000)

  test('refuses a url with no layout, and a slot the folder does not have', async () => {
    const { ok, output } = await check({
      'src/app/a/layout.tsx': "export default function A({ children }: LayoutProps<'/b'>) { return children }\n",
      'src/app/a/page.tsx': 'export default function A() { return null }\n',
      'src/app/c/layout.tsx':
        "export default function C({ children, side }: LayoutProps<'/c'>) { return <>{children}{side}</> }\n",
      'src/app/c/page.tsx': 'export default function C() { return null }\n',
    })

    expect(ok).toBe(false)
    expect(output).toMatch(/src\/app\/a\/layout\.tsx.*TS2344: Type '"\/b"'/)
    expect(output).toMatch(/src\/app\/c\/layout\.tsx.*Property 'side' does not exist/)
  }, 60_000)

  test('a slot with a page.tsx and no default.tsx is not handed to the layout, which says so', async () => {
    const { ok, output } = await check({
      'src/app/layout.tsx':
        'export default function Root({ children, side }: { children: React.ReactNode; side: React.ReactNode }) { return <html><body>{side}{children}</body></html> }\n',
      'src/app/@side/page.tsx': 'export default function Side() { return null }\n',
      'src/app/page.tsx': 'export default function Home() { return null }\n',
    })

    expect(ok).toBe(false)
    expect(output).toContain('src/app/layout.tsx receives { children: ReactNode; params: Promise<{}> }')
  }, 60_000)

  test('MiddlewareParams has the params of its folder, and those below it as optional', async () => {
    const { ok, output } = await check({
      'src/is.ts': `export type Is<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
export const is = <T extends true>(): T | void => {}
export const passedOn = (params: Record<string, string | undefined>) => params
`,
      'src/app/page.tsx': 'export default function Home() { return null }\n',
      'src/app/(shop)/items/middleware.ts': `
        import { is, passedOn, type Is } from '../../../is'
        export default function guard(params: MiddlewareParams<'/items'>) {
          is<Is<keyof typeof params, 'id' | 'path'>>()
          is<Is<typeof params.id, string | undefined>>()
          passedOn(params)
        }
      `,
      'src/app/(shop)/items/page.tsx': 'export default function Items() { return null }\n',
      // The page's schema makes a number of it; the middleware has the url's string.
      'src/app/(shop)/items/[id]/page.tsx': `
        export const params = { '~standard': { version: 1 as const, vendor: 'x', validate: (value: unknown) => ({ value: value as { id: number } }) } }
        export default function Item() { return null }
      `,
      'src/app/(shop)/items/[id]/middleware.ts': `
        import { is, type Is } from '../../../../is'
        export default [(params: MiddlewareParams<'/items/[id]'>) => {
          is<Is<typeof params.id, string>>()
          is<Is<keyof typeof params, 'id' | 'path'>>()
        }]
      `,
      // An api route is under the guard as a page is.
      'src/app/(shop)/items/[id]/files/[...path]/route.ts': 'export async function GET() { return {} }\n',
      'src/app/any/middleware.ts': `
        import { is, type Is } from '../../is'
        export default function any(params: MiddlewareParams) {
          is<Is<typeof params, Record<string, string | undefined>>>()
        }
      `,
      'src/app/any/page.tsx': 'export default function Any() { return null }\n',
    })

    expect(output).toBe('')
    expect(ok).toBe(true)
  }, 60_000)

  test('MiddlewareParams refuses a url with no middleware.ts, and a param no route under it has', async () => {
    const { ok, output } = await check({
      'src/app/a/middleware.ts': "export default function a(params: MiddlewareParams<'/b'>) { void params }\n",
      'src/app/a/page.tsx': 'export default function A() { return null }\n',
      'src/app/c/middleware.ts': "export default function c({ id }: MiddlewareParams<'/c'>) { void id }\n",
      'src/app/c/page.tsx': 'export default function C() { return null }\n',
    })

    expect(ok).toBe(false)
    expect(output).toMatch(/src\/app\/a\/middleware\.ts.*TS2344: Type '"\/b"'/)
    expect(output).toMatch(/src\/app\/c\/middleware\.ts.*Property 'id' does not exist/)
  }, 60_000)

  test('RouteContext and RouteHandler are global too', async () => {
    const { ok, output } = await check({
      'src/app/page.tsx': 'export default function Home() { return null }\n',
      'src/app/api/greet/[name]/route.ts': `
        export async function GET(_: Request, { params }: RouteContext<'/api/greet/[name]'>) {
          const { name } = await params
          return new Response(name satisfies string)
        }
        export const POST: RouteHandler<'/api/greet/[name]'> = async (_, { params }) => new Response((await params).name)
      `,
    })

    expect(output).toBe('')
    expect(ok).toBe(true)
  }, 60_000)

  test("RouteContext types a route.ts's params, query and body from the schemas it exports", async () => {
    const { ok, output } = await check({
      'src/app/page.tsx': 'export default function Home() { return null }\n',
      'src/app/(signed-in)/api/posts/[id]/route.ts': `
        import { z } from 'zod'
        export const params = z.object({ id: z.coerce.number() })
        export const searchParams = z.object({ draft: z.coerce.boolean() })
        const sent = z.object({ title: z.string() })
        export { sent as body }
        export async function POST(_: Request, { params, searchParams, body }: RouteContext<'/api/posts/[id]'>) {
          const { id } = await params
          const { draft } = await searchParams
          const { title } = await body
          return Response.json([id satisfies number, draft satisfies boolean, title satisfies string])
        }
      `,
      'src/app/api/notes/route.ts': `
        import { z } from 'zod'
        export const body = z.object({ text: z.string() })
        export async function POST(_: Request, { body }: RouteContext<never, never, typeof body>) {
          return Response.json(await body)
        }
      `,
    })

    expect(ok).toBe(false)
    expect(output).toContain('src/app/api/notes/route.ts')
    expect(output).not.toContain('api/posts')
  }, 60_000)

  test('fetchApi is typed by what a route.ts returns', async () => {
    const { ok, output } = await check({
      'src/app/page.tsx': 'export default function Home() { return null }\n',
      'src/app/api/orders/[id]/route.ts': `
        import { z } from 'zod'
        export const body = z.object({ title: z.string() })
        export async function GET(_: Request, { params }: RouteContext<'/api/orders/[id]'>) {
          return { id: (await params).id, at: new Date(), note: undefined, lines: [{ sku: 'a', by: null as Date | null }] }
        }
        export async function PATCH(_: Request, { body }: RouteContext<'/api/orders/[id]'>) {
          return { title: (await body).title }
        }
      `,
      'src/app/api/orders/new/route.ts': `
        import { json } from '@rsc-kit/core/routes'
        export const GET = () => ({ draft: true })
        export const POST = (request: Request) => (request.url ? json({ id: 1 }, { status: 201 }) : { id: 2, at: new Date() })
        // @ts-expect-error a refusal is thrown, not returned
        export const PUT = () => json({ message: 'no' }, { status: 404 })
      `,
      'src/app/api/mixed/route.ts': `
        export const GET = (request: Request) => (request.url ? { some: 1 } : Response.json({ other: 1 }))
      `,
      'src/lib/orders.ts': `
        import { fetchApi } from '@rsc-kit/core/routes'
        type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
        const is = <_ extends true>() => {}

        export async function use(id: number) {
          const order = await fetchApi(\`/api/orders/\${id}?full=1\`)
          is<Same<typeof order, { id: string; at: string; lines: { sku: string; by: string | null }[] }>>()

          const title = await fetchApi('/api/orders/1', { method: 'PATCH', json: { title: 'x' }, cache: 'no-store' })
          is<Same<typeof title, { title: string }>>()

          const draft = await fetchApi('/api/orders/new')
          is<Same<typeof draft, { draft: boolean }>>()

          const both = await fetchApi('/api/orders/new', { method: 'POST' })
          is<Same<typeof both, { id: number } | { id: number; at: string }>>()

          const mixed = await fetchApi('/api/mixed')
          is<Same<typeof mixed, any>>()

          // @ts-expect-error no such method
          await fetchApi('/api/orders/1', { method: 'DELETE' })
          // @ts-expect-error title is a string
          await fetchApi('/api/orders/1', { method: 'PATCH', json: { title: 1 } })
          // @ts-expect-error a page, not a route.ts
          await fetchApi('/')
        }
      `,
    })

    expect(output).toBe('')
    expect(ok).toBe(true)
  }, 60_000)
})
