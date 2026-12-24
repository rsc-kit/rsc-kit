// What each `vite dev` render read, for the badge the page shows in
// development (js/devRenderOverlay.ts).
//
// Loaded by the generated rsc entry under import.meta.env.DEV, so a
// production server bundle has none of it. Each page render runs inside a
// record held in async context; request.ts reports every read of the request
// to it (OBSERVED_READS there), from wherever in the render they happen - a component under a
// Suspense boundary included, since async context follows the render as it
// streams. The record is finished when the body has been sent, which is when
// the last boundary has rendered.
//
// The badge asks `/_rsc/dev/render?path=` for the latest render of the url it
// is showing. Keyed by path rather than by response: a document's headers are
// not readable from the page, and in dev the latest render of a url is the
// one on screen (or one a prefetch made of it, which reads the same).

import { AsyncLocalStorage } from 'node:async_hooks'
import type { RouteManifest } from './manifest.js'
import type { ReadObserver } from './request.js'
import { matchRoute } from './routing.js'
import { describeRender, type DevRenderFacts } from './devRenderReport.js'

/** Where the badge asks. Under the engine's own prefix, which no app route can claim. */
export const DEV_RENDER_PATH = '/_rsc/dev/render'

/** How long the badge's question waits for a render still streaming. */
const WAIT_MS = 3000

/** Urls remembered at once; the oldest goes first. */
const KEPT = 200

interface Observed {
  reads: string[]
  /** What the route's middleware read, which a build does not run. */
  guardReads: string[]
  status: number
  cache: DevRenderFacts['cache']
  finished: boolean
  done: Promise<void>
  finish: () => void
}

const current = new AsyncLocalStorage<Observed>()
const latest = new Map<string, Observed>() /** Set while a route's middleware runs. */

const guarding = new AsyncLocalStorage<true>()

/** The cache()d bodies running, outermost first, each with what it has read. */
const filling = new AsyncLocalStorage<Set<string>[]>()

/** What each cache()d answer was made from. */
const madeFrom = new WeakMap<object, Set<string>>()

function note(read: string): void {
  for (const reads of filling.getStore() ?? []) reads.add(read)

  const observed = current.getStore()

  if (!observed) return

  const list = guarding.getStore() ? observed.guardReads : observed.reads

  if (!list.includes(read)) list.push(read)
}

const observer: ReadObserver = Object.assign(note, {
  asGuard: <T>(run: () => T): T => guarding.run(true, run),
  fill<T>(answer: object, run: () => T): T {
    const reads = new Set<string>()

    madeFrom.set(answer, reads)

    return filling.run([...(filling.getStore() ?? []), reads], run)
  },
  reuse(answer: object, asker: string | null): void {
    // The accessor, and who asked this time: the first to ask is not why
    // this one is not stored.
    for (const read of madeFrom.get(answer) ?? []) {
      const accessor = read.replace(/ in .*$/, '')

      note(asker ? `${accessor} in ${asker}` : accessor)
    }
  },
})

;(globalThis as Record<symbol, unknown>)[Symbol.for('rsc-kit.observed-reads')] = observer

/** The path a render is remembered under: no query, no trailing slash. */
export function pathOf(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : '/'
}

/** A revalidate page's verdict, from the headers pageCache.ts put on it. */
export function cacheVerdict(headers: Headers): DevRenderFacts['cache'] {
  const status = headers.get('Cache-Status') ?? ''
  const detail = /fwd=bypass;\s*detail=([^;,\s]+)/.exec(status)?.[1] ?? null

  if (detail) return { kept: false, detail }
  if (/\bpublic\b/.test(headers.get('Cache-Control') ?? '')) return { kept: true, detail: null }

  return null
}

/**
 * Serve a request, noting what its render reads - or answer the badge.
 *
 * Only a GET or HEAD that comes back as a page (HTML or a payload) is kept:
 * an action's reads are the action's, and an asset or an api route is not
 * what the badge is about.
 */
export async function observeRender(
  request: Request,
  serve: (request: Request) => Promise<Response>,
  manifest: () => RouteManifest,
): Promise<Response> {
  const url = new URL(request.url)

  if (url.pathname === DEV_RENDER_PATH) return await answer(url, manifest())
  if (request.method !== 'GET' && request.method !== 'HEAD') return await serve(request)

  let finish = () => {}
  const done = new Promise<void>((resolve) => (finish = resolve))
  const observed: Observed = {
    reads: [],
    guardReads: [],
    status: 0,
    cache: null,
    finished: false,
    done,
    finish: () => {},
  }

  observed.finish = () => {
    observed.finished = true
    finish()
  }

  const response = await current.run(observed, () => serve(request))
  const type = response.headers.get('Content-Type') ?? ''

  if (!/^text\/(html|x-component)/.test(type)) return response

  observed.status = response.status
  observed.cache = cacheVerdict(response.headers)

  const key = pathOf(url.pathname)

  latest.delete(key)
  latest.set(key, observed)

  if (latest.size > KEPT) latest.delete(latest.keys().next().value!)

  if (!response.body) {
    observed.finish()

    return response
  }

  // Finished when the last byte has gone, or the reader stopped asking.
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      flush: () => observed.finish(),
    }),
  )

  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
}

async function answer(url: URL, manifest: RouteManifest): Promise<Response> {
  const path = pathOf(url.searchParams.get('path') ?? '/')
  const observed = latest.get(path)

  if (observed && !observed.finished) {
    await Promise.race([observed.done, new Promise((resolve) => setTimeout(resolve, WAIT_MS))])
  }

  const matched = matchRoute(manifest, path)
  const route = matched?.route ?? null
  const report = describeRender({
    path,
    route: route
      ? {
          component: route.component,
          revalidate: route.revalidate,
          ...(route.prerender === false ? { prerender: false as const } : {}),
          guarded: (route.middleware?.length ?? 0) > 0,
          unlisted: route.segments.some((segment) => segment.type !== 'static') && !route.staticParams,
        }
      : null,
    reads: observed?.reads ?? [],
    guardReads: observed?.guardReads ?? [],
    cache: observed?.cache ?? null,
    status: observed?.status ?? 0,
    streaming: observed ? !observed.finished : false,
    unseen: !observed && route !== null,
  })

  return new Response(JSON.stringify(report), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}
