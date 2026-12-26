import { Suspense } from 'react'
import { cache } from '@rsc-kit/core/cache'
import type { ComponentType, ReactNode } from 'react'
import { fieldErrors } from '@rsc-kit/core/action'
import { changed } from '@rsc-kit/core/changed'
import { draftMode } from '@rsc-kit/core/draft'
import type { GenerateMetadata, Metadata } from '@rsc-kit/core/metadata'
import { notFound } from '@rsc-kit/core/not-found'
import type { StandardSchemaV1 } from '@rsc-kit/core/standardSchema'
import { standardSchema } from '../standard.js'
import type { Issue } from '../standard.js'
import { Blocks } from '../blocks.js'
import type { Block, BlockValue } from '../blocks.js'
import { defineResource } from '../resource.js'
import { extrasOf } from '../resource.js'
import type { ColumnBuilder, Columns, DataSource, FieldOverride, FilterDefinition, FormSchema } from '../resource.js'

/** A page as it is stored. */
export interface PageRow {
  id: string | number
  title: string
  /** Its address without the leading slash: about, pricing/teams. */
  slug: string
  description?: string
  published: boolean
  blocks: BlockValue[]
}

/** What an editor saves. */
export type PageValues = Omit<PageRow, 'id'>

// oxlint-disable-next-line typescript/no-empty-object-type -- no fields of the app's own
type None = {}

export interface PagesDefinition<Own extends object = None> {
  /** The resource's name in the panel, and its url segment there. pages by default. */
  name?: string
  /** The kinds of block a page is built from, in the order an editor is offered them. */
  blocks: Block<any>[]
  /**
   * Where pages are kept. Its list() is also how a page is found by its
   * address: it is asked for filters: { slug }, and must honour it.
   */
  source: DataSource<PageRow & NoInfer<Own>, PageValues & NoInfer<Own>>
  /**
   * Fields of the app's own on every page - a social image, noindex, a
   * publish date - as an object schema of just those. The form shows them
   * after press's own, a save is checked by both, and the source is handed
   * them with the rest. It must describe itself as JSON Schema (zod 4.2+
   * does), or the form could not show them.
   */
  schema?: StandardSchemaV1<any, Own>
  /** Those fields as the app says them, over what the schema said: a label, an upload's storage, a textarea. */
  fields?: Record<string, FieldOverride | undefined>
  /**
   * A page's metadata, from what press made of it - its title and
   * description - and the page itself: where the app's own fields become
   * an openGraph image, robots or a canonical url.
   */
  metadata?: (page: PageRow & Own, metadata: Metadata) => Metadata | Promise<Metadata>
  /**
   * Whether a visitor is served the page: published by default. Asked on
   * every request, after the cache, so a page with a publish date goes live
   * on the first request after it, not when the lookup expires. An editor in
   * draft mode sees every page whatever it answers.
   */
  live?: (page: PageRow & Own) => boolean
  /**
   * Columns of the app's own, after the title, slug and Published: a kind,
   * a publish date. Sortable or searchable as in any resource, which the
   * source is asked to honour.
   */
  table?: (col: Columns<PageRow & Own>) => ColumnBuilder[]
  /** Filters above the table, as a resource's: an enum field of the app's own is a select of its values. */
  filters?: ((keyof Own & string) | FilterDefinition<PageRow & Own>)[]
  /**
   * Fields a duplicate leaves empty, besides the slug and Published, which it
   * always does: the app's own that belong to one page, such as a publish date.
   */
  duplicate?: { except: string[] }
  /** The column that changes with every save, so one editor cannot silently replace another's - see ResourceDefinition.version. */
  version?: keyof (PageRow & NoInfer<Own>) & string
  /** The slug served at the catch-all's root - the site's home page. home by default. */
  home?: string
  /** The sidebar's icon in the panel. */
  icon?: ComponentType
  /** What shows while a page is looked up. Nothing by default. */
  fallback?: ReactNode
  /**
   * Seconds a page, once looked up, is served without asking the source
   * again: 60 by default, false to ask on every request. A save in the panel
   * is live on the next visit either way; this bounds a change made around
   * the panel - straight in the database - and one made on another instance
   * when versions are not shared.
   */
  revalidate?: number | false
}

// The hyphen is escaped for the browser: it compiles a pattern with the v
// flag, where a bare one in a class is an error, and the attribute was dropped.
const SLUG = /^[a-z0-9\-]+(\/[a-z0-9\-]+)*$/

const issue = (field: string, message: string): Issue => ({ message, path: [field] })

/**
 * A page's schema, written out rather than taken from a validation library,
 * which press does not depend on. It says what it is as JSON Schema too, so
 * the form gets the same browser checks a zod schema's would.
 */
const pageSchema = standardSchema<PageValues>(
  (input) => {
    const value = (input ?? {}) as Record<string, unknown>
    const issues: Issue[] = []
    const title = typeof value.title === 'string' ? value.title.trim() : ''
    const slug = typeof value.slug === 'string' ? value.slug : ''
    const description = typeof value.description === 'string' ? value.description : undefined

    if (title === '') issues.push(issue('title', 'A page needs a title.'))
    else if (title.length > 200) issues.push(issue('title', 'Keep the title under 200 characters.'))
    if (!SLUG.test(slug))
      issues.push(issue('slug', 'Lowercase letters, digits and dashes, with / between parts: pricing/teams.'))
    if (description !== undefined && description.length > 300)
      issues.push(issue('description', 'Keep the description under 300 characters.'))
    if (!Array.isArray(value.blocks)) issues.push(issue('blocks', 'A page is a list of blocks.'))

    if (issues.length > 0) return { issues }

    return {
      value: {
        title,
        slug,
        ...(description ? { description } : {}),
        published: value.published === true,
        blocks: value.blocks as BlockValue[],
      },
    }
  },
  () => ({
    type: 'object',
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 200 },
      slug: { type: 'string', pattern: SLUG.source },
      description: { type: 'string', maxLength: 300 },
      published: { type: 'boolean' },
      blocks: { type: 'array' },
    },
    required: ['title', 'slug', 'published', 'blocks'],
  }),
)

type Described = { properties?: Record<string, unknown>; required?: string[] }

/**
 * press's page schema and the app's own fields as one: each checks what it
 * knows, both refusals are shown together, and the values are merged. The
 * JSON Schema is merged too, which is where the form learns the fields.
 */
function withOwn(own: StandardSchemaV1<any, object>): FormSchema {
  const json = (own['~standard'] as { jsonSchema?: { input?: (options: { target: string }) => unknown } }).jsonSchema
    ?.input

  if (!json)
    throw new Error(
      '[press] definePages schema must describe itself as JSON Schema (zod 4.2+ does), or the form cannot show its fields',
    )

  const merged = (options: { target: string }) => {
    const mine = pageSchema['~standard'].jsonSchema!.input() as Described
    const theirs = json(options) as Described
    const taken = Object.keys(theirs.properties ?? {}).find((name) => name in (mine.properties ?? {}))

    if (taken) throw new Error(`[press] definePages schema has ${taken}, which is press's own`)

    return {
      ...theirs,
      ...mine,
      properties: { ...mine.properties, ...theirs.properties },
      required: [...(mine.required ?? []), ...(theirs.required ?? [])],
    }
  }

  // Asked once here, so a clash is said at definePages rather than when the panel first draws the form.
  merged({ target: 'draft-2020-12' })

  return {
    '~standard': {
      version: 1,
      vendor: '@rsc-kit/press',
      validate: async (input: unknown) => {
        const [base, extra] = await Promise.all([
          pageSchema['~standard'].validate(input),
          own['~standard'].validate(input),
        ])
        const issues = [...(base.issues ?? []), ...(extra.issues ?? [])]

        if (issues.length > 0) return { issues }

        return {
          value: {
            ...(extra as { value: Record<string, unknown> }).value,
            ...(base as { value: PageValues }).value,
          },
        }
      },
      jsonSchema: { input: merged, output: merged },
    },
  } as FormSchema
}

/**
 * Pages an editor builds in the panel from the app's blocks - a landing
 * page, an about page, a pricing page - served by one catch-all route:
 *
 *     // src/app/[...path]/page.tsx
 *     export default site.Page
 *     export const generateMetadata = site.generateMetadata
 *
 *     // src/app/[...path]/middleware.ts
 *     export default site.middleware
 *
 *     // the panel
 *     resources: [site.resource, ...]
 *
 * A page is looked up once and kept for `revalidate` seconds (60), in the
 * store installCacheStore() names - memory unless the app says otherwise. A
 * save in the panel is live on the next visit all the same; nothing is
 * rebuilt.
 */
export function definePages<Own extends object = None>(definition: PagesDefinition<Own>) {
  const home = definition.home ?? 'home'
  const blocks = definition.blocks
  // The app's fields ride along with press's own: one row type inside, typed by the app outside.
  const source = definition.source as unknown as DataSource<PageRow, PageValues>
  const live = (definition.live ?? ((page: PageRow) => page.published)) as (page: PageRow) => boolean
  const everywhere = { tenant: null }

  if (!SLUG.test(home)) throw new Error(`[press] home is a slug: ${JSON.stringify(home)}`)

  for (const [index, block] of blocks.entries()) {
    if (blocks.findIndex((candidate) => candidate.name === block.name) !== index)
      throw new Error(`[press] two blocks are named ${block.name}`)
  }

  const bySlug = async (slug: string): Promise<PageRow | null> =>
    (await source.list({ dir: 'asc', page: 1, perPage: 1, filters: { slug }, searchable: [] }, everywhere)).rows.find(
      (row) => row.slug === slug,
    ) ?? null

  // An address is one page's. Checked here, so a memory or API source need
  // not, and refused under the field like the schema's own refusals.
  const unique = async (slug: string, id: string | null) => {
    const taken = await bySlug(slug)

    if (taken && String(taken.id) !== id) fieldErrors({ slug: `${taken.title} is already at /${slug}.` })
  }

  const name = definition.name ?? 'pages'
  // One name for every page: a save can move a page's address or unpublish
  // it, so it is not only its own lookup that goes stale.
  const tag = `press:${name}`

  /** Run a write, then say pages changed, so the next lookup asks the source. */
  const saving = async <T,>(write: Promise<T>): Promise<T> => {
    const done = await write

    await changed(tag)

    return done
  }

  const guarded: DataSource<PageRow, PageValues> = {
    list: (query, context) => source.list(query, context),
    find: (id, context) => source.find(id, context),
    ...extrasOf(source),
    create: async (values, context) => {
      await unique(values.slug, null)

      return saving(source.create(values, context))
    },
    update: async (id, values, context) => {
      await unique(values.slug, id)

      return saving(source.update(id, values, context))
    },
    delete: (id, context) => saving(source.delete(id, context)),
  }

  const resource = defineResource<PageRow>()({
    name,
    key: 'id',
    title: 'title',
    ...(definition.icon ? { icon: definition.icon } : {}),
    ...(definition.version ? { version: definition.version as keyof PageRow & string } : {}),
    description: 'Built from blocks, and live at their address once published.',
    preview: (row) => '/' + (row.slug === home ? '' : row.slug),
    source: guarded,
    table: (col) => [
      col.text('title').searchable().sortable(),
      col.text('slug').searchable().sortable(),
      col.boolean('published').sortable(),
      ...(definition.table?.(col as unknown as Columns<PageRow & Own>) ?? []),
    ],
    ...(definition.filters ? { filters: definition.filters as FilterDefinition<PageRow>[] } : {}),
    form: definition.schema ? withOwn(definition.schema) : pageSchema,
    fields: {
      slug: { description: `Its address, without the leading slash. ${home} is the home page.` },
      description: { type: 'textarea', description: 'For search engines and link previews.' },
      blocks: { label: 'Content', blocks },
      ...definition.fields,
    },
    // A page started from another: an unpublished one kept as a layout is
    // how a site offers them. Its address is its own, and it starts a draft.
    duplicate: { except: ['slug', 'published', ...(definition.duplicate?.except ?? [])] },
  })

  // The page at an address, live or not: whether a visitor is served it is
  // asked after the cache, so a publish date is not held back by a kept answer.
  const lookup = async (path: string): Promise<PageRow | null> =>
    // The home page lives at the root, not also at /home.
    path === home ? null : bySlug(path === '' ? home : path)

  const revalidate = definition.revalidate ?? 60

  if (revalidate !== false && !(revalidate > 0))
    throw new Error(`[press] revalidate is seconds above 0, or false: ${revalidate}`)

  /**
   * The page at a catch-all's path, published, or null. Once per request
   * however many ask, and kept between requests for `revalidate` seconds or
   * until a page is saved - so a visit does not ask the source at all.
   */
  const kept =
    revalidate === false ? cache(lookup) : cache(lookup, { key: `press.pages.${name}`, revalidate, tags: [tag] })

  // A catch-all is handed every url nothing else answers. One that could not
  // be a slug is no page, said without asking the source or keeping the
  // answer: a run of junk paths was a query each, and pushed real pages out.
  const found = async (path: string): Promise<PageRow | null> => {
    const page = path === '' || (path.length <= 200 && SLUG.test(path)) ? await kept(path) : null

    // An editor previewing sees a page before it is live.
    return page && (live(page) || (await draftMode()).isEnabled) ? page : null
  }
  const find = found as (path: string) => Promise<(PageRow & Own) | null>

  // The catch-all's value, whatever it is named. It is the last param: a
  // catch-all comes last, and a route may have others before it - a tenant's
  // host segment, a [locale] - which the first one was.
  const pathIn = (params: Record<string, string | undefined> | undefined) =>
    String(Object.values(params ?? {}).at(-1) ?? '')
  const pathOf = async (params: Promise<Record<string, string | undefined>>) => pathIn(await params)

  async function Content({ params }: { params: Promise<Record<string, string | undefined>> }) {
    const page = await find(await pathOf(params))

    if (!page) notFound()

    return <Blocks blocks={blocks} value={page.blocks} />
  }

  /** The catch-all route's page. Its param may have any name, and others may come before it. */
  function Page({ params }: { params: Promise<Record<string, string | undefined>> }) {
    return (
      <Suspense fallback={definition.fallback ?? null}>
        <Content params={params} />
      </Suspense>
    )
  }

  /**
   * The same lookup before anything is sent, so an address with no page is
   * a real 404. The page's own notFound() is under the shell, which a stored
   * route sends with a 200 before the lookup has answered.
   */
  async function middleware(params: Record<string, string | undefined>) {
    if (!(await find(pathIn(params)))) notFound()
  }

  const generateMetadata: GenerateMetadata<Record<string, string | undefined>> = async ({ params }) => {
    const page = await find(await pathOf(params))

    if (!page) return {}

    const metadata: Metadata = { title: page.title, ...(page.description ? { description: page.description } : {}) }

    return definition.metadata ? definition.metadata(page, metadata) : metadata
  }

  /**
   * Whether a visitor is served a page, by the same rule find() uses - for
   * anything that lists pages, a sitemap or a menu, so it never lists one
   * that would 404. Draft mode is not asked: a list is for visitors.
   */
  const isLive = live as (page: PageRow & Own) => boolean

  return { resource, Page, generateMetadata, middleware, find, live: isLive, blocks }
}

export type Pages = ReturnType<typeof definePages>
