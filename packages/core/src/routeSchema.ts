// Typing and checking what a url carries.
//
//   // src/app/posts/[slug]/page.tsx
//   export const params = z.object({ slug: z.string().min(1) })
//   export const searchParams = z.object({
//     page: z.coerce.number().int().min(1).default(1),
//   })
//
// Both are ordinary exports beside the page, read by the build the same way
// `metadata` and `generateStaticParams` are. Any Standard Schema works — Zod,
// Valibot, ArkType — because the schema is asked to validate itself and this
// module never imports one.
//
// What it buys beyond types: `?page=3` arrives as the number 3 rather than the
// string "3", a missing one arrives as the default rather than undefined, and
// `?page=banana` is refused in one place instead of surviving as NaN into
// whatever the page does with it.
//
// The two fail differently, and that is the point of having both:
//
//   params        a url that does not describe a page. /posts/ tells a
//                 crawler and a cache 404, not 500, so this is notFound().
//   searchParams  the page exists and the query was wrong, which is the
//                 nearest error.tsx — the same place any other bad input goes.

import type { ReactNode } from 'react'

import { issuesToErrors, type StandardSchemaV1 } from './js/standardSchema.js'
import { NotFoundSignal } from './notFound.js'
import type {
  ApiBody,
  ApiParamsSchema,
  ApiPattern,
  ApiQuery,
  DeeperParams,
  LayoutPattern,
  LayoutSlots,
  MiddlewarePattern,
  RouteParamsSchema,
  RoutePattern,
  RouteQuery,
} from './routes.js'

export type { StandardSchemaV1 }

/** What a page gets from its own `params` export, already parsed. */
export type ParamsOf<S> = S extends StandardSchemaV1<unknown, infer Out> ? Out : never

/**
 * The props a page receives, by its route:
 *
 *     export const searchParams = z.object({ page: z.coerce.number().default(1) })
 *
 *     export default async function Post({ params, searchParams }: PageProps<'/posts/[slug]'>) {
 *       const { slug } = await params         // string
 *       const { page } = await searchParams   // number, from the schema above
 *     }
 *
 * The build wrote down which schemas each route's page exports, so the route
 * is all there is to say, and it is checked against the ones that exist. The
 * generated rsc-routes.d.ts declares this as a global too, so a page imports
 * nothing. The route has to be written because a type cannot tell which file
 * it is used in.
 *
 * With no route, the props of any page: a record of strings and a
 * URLSearchParams, for a component several pages hand theirs to.
 */
export interface PageProps<P extends RoutePattern = never> {
  params: Promise<[P] extends [never] ? Record<string, string> : RouteParams<P>>
  searchParams: Promise<[P] extends [never] ? URLSearchParams : RouteQuery<P>>
}

/**
 * The props a layout receives, by the url of its folder:
 *
 *     // src/app/teams/[team]/layout.tsx, beside an @activity folder
 *     export default function Team({ children, params, activity }: LayoutProps<'/teams/[team]'>) {
 *
 * `params` holds its own segments and those above it, as strings: a page's
 * schema is the page's, and a layout stays mounted while a deeper param
 * changes. Each `@slot` in the folder is a prop of its name. A global too, as
 * PageProps is.
 *
 * With no route, what every layout is handed.
 */
export type LayoutProps<P extends LayoutPattern = never> = {
  children: ReactNode
  params: Promise<[P] extends [never] ? Record<string, string> : ApiParams<P>>
} & { [K in LayoutSlots<P>]: ReactNode }

/**
 * What a middleware.ts is called with, by the url of its folder:
 *
 *     // src/app/items/[id]/middleware.ts
 *     export default async function middleware({ id }: MiddlewareParams<'/items/[id]'>) {
 *
 * A plain object, not a promise: the params of the route that was asked for,
 * as the url has them. A page's `params` schema has not run, so `id` is a
 * string whatever the schema makes of it, and may be one it refuses.
 *
 * A param of a folder below is optional, since the middleware runs for the
 * routes without it too. A global, as PageProps is.
 *
 * With no url, the params of any route.
 */
export type MiddlewareParams<P extends MiddlewarePattern = never> = [P] extends [never]
  ? Record<string, string | undefined>
  : ApiParams<P> & { [K in DeeperParams<P>]?: string }

/** A route's params: its page's schema's output, or a string for each segment. */
type RouteParams<P extends string> = [RouteParamsSchema<P>] extends [undefined]
  ? ApiParams<P>
  : ParamsOf<RouteParamsSchema<P>>

/**
 * The names a pattern binds: `/api/greet/[name]` binds `name`, and
 * `/docs/[...path]` binds `path` — one string, the slashes kept. A catch-all
 * comes last, so what is left to read is before it.
 */
type SegmentNames<P extends string> = P extends `${infer Before}[...${infer N}]`
  ? N | SegmentNames<Before>
  : P extends `${string}[${infer N}]${infer Rest}`
    ? N | SegmentNames<Rest>
    : never

/** What a route's params resolve to, from its pattern: `{ name: string }`. */
export type ApiParams<P extends string> = { [K in SegmentNames<P>]: string }

/**
 * The second argument of an api route's handler.
 *
 * Every field is a promise, because the engine hands them lazily - a route
 * that never awaits its query string provably does not vary by it, so the
 * build can store one answer - and a sync read of `params.name` has to be a
 * compile error rather than a route that quietly answers 404 to everything.
 *
 * Name the route, and each is typed from the schema its route.ts exports:
 *
 *     export const body = z.object({ title: z.string() })
 *
 *     export async function POST(request: Request, { params, body }: RouteContext<'/api/orders/[id]'>) {
 *       const { id } = await params      // string, or what a params schema makes it
 *       const { title } = await body     // string, from the schema above
 *     }
 *
 * The build wrote down which schemas each route.ts exports, as it does for
 * PageProps, and the route is checked against the ones it found. A global too.
 *
 * With no route, the context of any: the raw segments, the raw
 * URLSearchParams and an unchecked body.
 */
export interface RouteContext<P extends ApiPattern = never> {
  params: Promise<[P] extends [never] ? Record<string, string> : ApiRouteParams<P>>
  searchParams: Promise<[P] extends [never] ? URLSearchParams : ApiQuery<P>>
  /** Undefined for a method with no body; a promise of the parsed body otherwise. */
  body: [P] extends [never] ? Promise<unknown> | undefined : ApiBody<P>
}

/** An api route's params: its schema's output, or a string for each segment. */
type ApiRouteParams<P extends string> = [ApiParamsSchema<P>] extends [undefined]
  ? ApiParams<P>
  : ParamsOf<ApiParamsSchema<P>>

/**
 * A whole handler, typed from the route it answers:
 *
 *     export const GET: RouteHandler<'/api/greet/[name]'> = async (request, { params }) => …
 */
export type RouteHandler<P extends ApiPattern = never> = (request: Request, context: RouteContext<P>) => unknown

/**
 * What a handler returned, as a Response: its own, or its data as JSON.
 *
 * Nothing is refused rather than sent as an empty answer, because a forgotten
 * `return` looks the same, and so is a body on its own: JSON makes `{}` of one.
 * By tag as well as by class, for a Response another realm or a server's own
 * faster one made.
 */
export function apiAnswer(answer: unknown, handler: string): Response {
  if (answer instanceof Response || Object.prototype.toString.call(answer) === '[object Response]') {
    return answer as Response
  }

  if (answer === undefined || answer instanceof ReadableStream || answer instanceof Blob) {
    throw new Error(
      `[rsc-kit] ${handler} returned ${answer === undefined ? 'nothing' : 'a body on its own'}. ` +
        'Return data, which is sent as JSON, or a Response: new Response(null, { status: 204 }) for no content.',
    )
  }

  return Response.json(answer)
}

/**
 * The mark that says a refusal came from a route schema.
 *
 * Symbol.for for the reason every mark in this package is: the app's pages are
 * bundled apart from the engine, so each side gets its own copy of this class
 * and `instanceof` is false between them.
 */
const MARK = Symbol.for('@rsc-kit/core.route-input-error')

/** A query string the page's own schema refused. */
export class SearchParamsError extends Error {
  public readonly errors: Record<string, string[]>

  constructor(errors: Record<string, string[]>) {
    super('The query string is not valid.')
    this.name = 'SearchParamsError'
    this.errors = errors
    ;(this as unknown as Record<symbol, boolean>)[MARK] = true
  }
}

/** Whether this is a refused query string, whichever copy of the class built it. */
export function isSearchParamsError(error: unknown): error is SearchParamsError {
  return typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[MARK] === true
}

/**
 * A URLSearchParams as the object a schema expects.
 *
 * A key that appears more than once becomes an array, and one that appears
 * once stays a scalar — so `?tag=a&tag=b` reaches `z.array(z.string())` and
 * `?q=shoes` reaches `z.string()` without the schema having to know which
 * shape the url happened to take.
 */
export function searchParamsToObject(search: URLSearchParams): Record<string, unknown> {
  const out: Record<string, unknown> = {}

  for (const key of new Set(search.keys())) {
    // Assigning it is replacing this object's prototype, not adding a key.
    if (key === '__proto__') continue

    const all = search.getAll(key)

    out[key] = all.length > 1 ? all : all[0]
  }

  return out
}

/**
 * Run a page's `params` schema, or hand back what the url gave.
 *
 * A refusal is notFound() rather than an error: the route matched a pattern,
 * but the values in it do not describe a page, and 404 is the answer a crawler
 * and a cache both need.
 */
export async function parseParams(
  schema: StandardSchemaV1 | undefined,
  value: Record<string, unknown>,
): Promise<unknown> {
  if (!schema) return value

  const result = await schema['~standard'].validate(value)

  if (result.issues && result.issues.length > 0) {
    // The message is for a log, never a response: it repeats back a piece of
    // the url, and the not-found page is what the visitor sees either way.
    throw new NotFoundSignal(
      'No page for these params: ' +
        Object.entries(issuesToErrors(result.issues))
          .map(([field, messages]) => `${field || 'params'} ${messages[0]}`)
          .join(', '),
    )
  }

  return result.value
}

/**
 * Run a page's `searchParams` schema, or hand back the URLSearchParams.
 *
 * A refusal throws into the nearest error.tsx, which can read `errors` for the
 * fields. The page exists — only the query was wrong — so this is deliberately
 * not a 404.
 */
export async function parseSearchParams(
  schema: StandardSchemaV1 | undefined,
  search: URLSearchParams,
): Promise<unknown> {
  if (!schema) return search

  const result = await schema['~standard'].validate(searchParamsToObject(search))

  if (result.issues && result.issues.length > 0) {
    throw new SearchParamsError(issuesToErrors(result.issues))
  }

  return result.value
}

/**
 * Its own mark, not the query string's.
 *
 * Sharing one was a real bug for as long as it took a test to run: both
 * refusals answered the check for a bad query string, whichever was asked
 * first, so every refused body came back 400 instead of 422.
 */
const BODY_MARK = Symbol.for('@rsc-kit/core.body-error')

/** A request body the route's own schema refused. */
export class BodyError extends Error {
  public readonly errors: Record<string, string[]>

  constructor(errors: Record<string, string[]>) {
    super('The request body is not valid.')
    this.name = 'BodyError'
    this.errors = errors
    ;(this as unknown as Record<symbol, boolean>)[BODY_MARK] = true
  }
}

/**
 * A json body that does not parse, read by the route itself.
 *
 * A SyntaxError still, so a route that catches one to answer its own way
 * goes on catching it. One that does not is answered the way a schema answers
 * the same body - 422 with the error on the body as a whole - rather than as
 * the server's own failure: the 500 said the server was broken, and logged a
 * stack for every client that posted something that was not json.
 */
class MalformedJson extends SyntaxError {
  public readonly errors: Record<string, string[]> = { '': ['The request body could not be read.'] }

  constructor(cause: unknown) {
    super('The request body is not valid JSON.', { cause })
    this.name = 'SyntaxError'
    ;(this as unknown as Record<symbol, boolean>)[BODY_MARK] = true
  }
}

/** Make request.json() on this request refuse malformed json as a body error. */
export function refuseMalformedJson(request: Request): void {
  const json = request.json

  request.json = async function (this: Request) {
    try {
      return await json.call(this)
    } catch (error) {
      if (error instanceof SyntaxError) throw new MalformedJson(error)
      throw error
    }
  }
}

/**
 * Whether this is a refused body, whichever copy of the class built it.
 *
 * The mark rather than instanceof, for the reason every check in this package
 * uses one: an api route is bundled apart from the engine that calls it, so
 * each side has its own copy of this class and instanceof is false between
 * them — the refusal would surface as an unhandled 500.
 */
export function isBodyError(error: unknown): error is BodyError {
  return typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[BODY_MARK] === true
}

/**
 * Run a route's `body` schema against whatever the request carries.
 *
 * JSON and form encodings both, because an api route answers a url and a url
 * is posted to by both. Anything else is handed to the schema as the raw text,
 * which is the only honest thing to do with a body this does not understand.
 */
export async function parseBody(schema: StandardSchemaV1 | undefined, request: Request): Promise<unknown> {
  if (!schema) return undefined

  const type = request.headers.get('Content-Type') ?? ''
  let raw: unknown

  try {
    if (type.includes('json')) {
      raw = await request.json()
    } else if (type.includes('form')) {
      raw = searchParamsToObject(new URLSearchParams(await request.text()))
    } else {
      raw = await request.text()
    }
  } catch {
    // Malformed json is a refusal about the body as a whole rather than any
    // field, which is the empty-string key the form errors already use.
    throw new BodyError({ '': ['The request body could not be read.'] })
  }

  const result = await schema['~standard'].validate(raw)

  if (result.issues && result.issues.length > 0) {
    throw new BodyError(issuesToErrors(result.issues))
  }

  return result.value
}
