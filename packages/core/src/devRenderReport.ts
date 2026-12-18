// What `vite dev`'s badge says about a page: how production will answer it,
// and why. See devRenders.ts for where the facts come from.
//
// Dev renders every page per request, so it cannot simply report what the
// build decided - there is no build. What it can report honestly is two kinds
// of thing, and the wording keeps them apart:
//
//   - A revalidate page is judged on every render by the same check
//     production makes (pageCache.ts), and dev runs that check. Its verdict -
//     kept by a shared cache, or sent private and why - is a fact.
//   - Anything else is stored or not by the build, which renders the page
//     with no request. Dev sees what this render reached for that a build
//     cannot answer - cookies(), searchParams, rpc() - and says what the
//     build does with a page that does that, as the rule it is. It never
//     names a verdict the build has not reached.

/** What one dev render of a url observed, gathered by devRenders.ts. */
export interface DevRenderFacts {
  /** The url path, without its query. */
  path: string
  /** The page route that answered it, or null for none. */
  route: {
    /** `app/dashboard/page`. */
    component: string
    /** `export const revalidate`, when the page or a layout above it has one. */
    revalidate?: number
    /** `export const prerender = false`: a revalidate page left to its first visit. */
    prerender?: false
    /** A `[param]` route that lists no urls with generateStaticParams. */
    unlisted: boolean
  } | null
  /** What the render read of the request, with where: `cookies() in Header`. */
  reads: string[]
  /** Backend calls the render made: `rpc("Shared.user")`. */
  calls: string[]
  /** A revalidate page's verdict, from its own response headers. */
  cache: { kept: boolean; detail: string | null } | null
  /** The response's status. */
  status: number
  /** The body was still streaming when the badge asked: the reads so far. */
  streaming: boolean
  /** No render of this url has been seen since the dev server started. */
  unseen?: boolean
}

export type DevRenderKind = 'stored' | 'shell' | 'backend' | 'kept' | 'private' | 'none'

export interface DevRenderReport {
  path: string
  kind: DevRenderKind
  /** The build's mark for the kind, where it has one: ○ ◐ ƒ. */
  mark: string
  /** Two or three words, for the collapsed badge. */
  label: string
  /** What production does with this page, in one or two sentences. */
  production: string
  /** Why, one line each. */
  reasons: string[]
  /** How the badge knows: a judgement production makes, or what this render read. */
  basis: string
  /** The page's own file, for the reader to open. */
  file: string | null
}

/** What a cache refusal's `detail` means, for one that is not a read. Matches pageCache.ts's log. */
const REFUSALS: Record<string, string> = {
  'payload-url': 'a payload was asked for without its ?_rsc= key, or a document with one',
  'host-middleware': "the route has backend middleware, which runs against the visitor's session",
  'set-cookie': 'the answer set a cookie',
  nonce: 'the answer carries a CSP nonce, which a shared copy would give every visitor',
  status: 'only a 200 or a 404 is kept',
  'failed-render': 'React reported a failure inside the payload',
}

const OBSERVED =
  'Seen in this dev render. The build decides by rendering the page with no request: `vite build` prints its verdict for every route.'

const JUDGED = 'Judged on this render by the same check production makes on every render of a revalidate page.'

/**
 * The reads a build cannot answer, which is what keeps a page from being
 * stored whole. prefetching(), requestClientIp() and requestFromCrawler()
 * answer a build plainly - false, null, false - so they only matter to a
 * revalidate page, whose verdict names them itself.
 */
const BUILD_CANNOT_ANSWER = /^(cookies\(\)|headers\(\)|request\(\)|connection\(\)|url\(\)|searchParams\b)/

/** The token a cache refusal names a read by - pageCache.ts's detailOf(). */
function detailOf(read: string): string {
  return read.replace(/\(.*$/, '').replace(/[^a-z-]/gi, '-')
}

/** One read, as a reason: `cookies() in Header` → `reads cookies() in Header`. */
export function readReason(read: string): string {
  return (read.startsWith('connection()') ? 'calls ' : 'reads ') + read
}

/** One backend call, as a reason. */
export function callReason(call: string): string {
  return `calls ${call}`
}

export function describeRender(facts: DevRenderFacts): DevRenderReport {
  const { path, route } = facts
  const file = route ? route.component : null
  const streaming = facts.streaming ? ' Still streaming when asked: these are the reads so far.' : ''
  const report = (
    kind: DevRenderKind,
    mark: string,
    label: string,
    production: string,
    reasons: string[],
    basis: string,
  ): DevRenderReport => ({
    path,
    kind,
    mark,
    label,
    production,
    reasons,
    basis: basis + streaming,
    file,
  })

  if (facts.unseen) {
    return report(
      'none',
      '',
      'Not seen yet',
      'This url has not been rendered since the dev server started.',
      [],
      'Reload the page to render it.',
    )
  }

  if (!route) {
    return report(
      'none',
      '',
      'No page',
      `No page route matches ${path}.`,
      [],
      facts.status === 404 ? 'Answered 404.' : '',
    )
  }

  const reads = facts.reads.filter((read) => BUILD_CANNOT_ANSWER.test(read)).map(readReason)
  const calls = facts.calls.map(callReason)

  if (route.revalidate && route.revalidate > 0) {
    const revalidate = `revalidate: ${route.revalidate}`

    if (facts.cache?.kept) {
      const when =
        route.prerender === false
          ? 'Rendered on its first visit (export const prerender = false)'
          : route.unlisted
            ? 'Rendered on its first visit - the build renders only the urls generateStaticParams lists -'
            : 'Rendered at build'

      return report(
        'kept',
        '○',
        `Kept ${route.revalidate} s`,
        `${when}, then kept by a shared cache and refreshed every ${route.revalidate} s behind a visitor.`,
        [revalidate, ...calls.map((call) => `${call}, sent with no session`)],
        JUDGED,
      )
    }

    // A read names itself, and where; anything else is the check's own token.
    const detail = facts.cache?.detail ?? null
    const named = detail ? facts.reads.filter((read) => detailOf(read) === detail).map(readReason) : []
    const why = !detail ? [] : named.length ? named : [REFUSALS[detail] ?? `reads ${detail}`]

    return report(
      'private',
      'ƒ',
      'Private',
      'Sent private on every request despite revalidate: rendered for each visitor and kept by nothing.' +
        (route.prerender === false || route.unlisted || !named.length
          ? ''
          : " `vite build` renders this page, and a read of the visitor fails it: take revalidate off for a per-request page, or say `export const prerender = false` if what it reads is the server's own."),
      [revalidate, ...why],
      facts.cache ? JUDGED : `${JUDGED} This answer carried no verdict - it was not a 200 or a 404.`,
    )
  }

  const unlisted = route.unlisted
    ? ['a [param] route with no generateStaticParams: whatever reads its params streams too']
    : []

  if (reads.length) {
    return report(
      'shell',
      '◐',
      'Not stored whole',
      'The build stores a shell and streams what reads the request, if each read is inside a <Suspense> or below a loading.tsx. A read above every boundary fails the build.',
      [...reads, ...calls, ...unlisted],
      OBSERVED,
    )
  }

  if (calls.length) {
    return report(
      'backend',
      '◐',
      'Asks the backend',
      'The build asks the backend for these: what it answers the same for everyone is stored with the page, and a call that reads the visitor - the session, a cookie - streams per request. A build with no backend to ask streams them all.',
      [...calls, ...unlisted],
      OBSERVED,
    )
  }

  return report(
    'stored',
    '○',
    'Stored whole',
    "Nothing here reads the request, so the build stores the page whole - if its data arrives within the build's 2 s budget.",
    unlisted.length ? unlisted : ['reads nothing a build cannot answer'],
    OBSERVED,
  )
}
