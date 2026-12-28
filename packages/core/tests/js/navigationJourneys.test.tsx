/**
 * Whole navigation journeys, driven through the real router.
 *
 * Every navigation bug this feature produced lived in a journey rather than a
 * unit: hover-then-click lost the segment depth and rendered a page with no
 * layouts; visiting a section with its own layout wiped retention on the way
 * in; going back from one refused to restore. The store, the boundary and the
 * depth arithmetic each passed their own tests throughout.
 *
 * So this drives navigate.ts itself — its prefetch cache, its history handling,
 * its restore path — against a server that answers the segment protocol the
 * way the host does. Only the transport and the Flight encoding are stood in
 * for; the routing is the real thing.
 */

import { registerDom } from './dom'

registerDom()

import { act, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  applyRevalidated,
  applyRevalidations,
  followActionRedirect,
  navigate,
  prefetch,
  refresh,
  setCallServer,
  setDeserializer,
  setHeldLayouts,
  setInterceptManifest,
  forgetOtherPages,
  setHeldHandlers,
  setNavigateHandler,
  setPrerenderHandler,
  setReplaceRootHandler,
  setRestoreHandler,
  setStaticPayloads,
} from '../../src/js/navigate'
import { setStaticRoutes } from '../../src/js/staticRoutes'
import { SegmentBoundary } from '../../src/js/SegmentBoundary'
import { SlotBoundary } from '../../src/js/SlotBoundary'
import {
  clearSegments,
  dropHidden,
  isHeld,
  isPrerendered,
  prerenderSegment,
  restoreSegments,
  setSegment,
} from '../../src/js/segmentStore'

// ── The app the server renders ───────────────────────────────────────────────

const ROUTES: Record<string, string[]> = {
  '/a': ['app/layout', 'app/docs/layout'],
  '/b': ['app/layout', 'app/docs/layout'],
  // A section with a layout of its own: the shared depth is less than either
  // chain, which is the shape that broke retention.
  '/deep': ['app/layout', 'app/docs/layout', 'app/docs/deep/layout'],
  // A second page under the same section layout - a category page and
  // another category, both under products/[category]/layout.
  '/deep/two': ['app/layout', 'app/docs/layout', 'app/docs/deep/layout'],
  // Shares only the root.
  '/other': ['app/layout', 'app/other/layout'],
  // Lives under /deep's layout, and is intercepted into that layout's slot.
  '/deep/item/1': ['app/layout', 'app/docs/layout', 'app/docs/deep/layout'],
  // Its own root layout, sharing nothing — a route group with separate chrome,
  // which is how a route escapes the layout that would force a runtime on it.
  '/marketing': ['app/(marketing)/layout'],
  // A page that decides, inside a boundary, that the visitor belongs at /a.
  '/refuses': ['app/layout', 'app/docs/layout'],
  // Guarded: the server redirects it to /a before rendering anything.
  '/guarded': ['app/layout', 'app/docs/layout'],
}

/** Where a page redirects to, when it does — the way a row's error digest carries it. */
const REDIRECTS: Record<string, string> = { '/refuses': '/a' }

function Redirects({ to }: { to: string }): ReactNode {
  const error = new Error(`Redirect to ${to}`) as Error & { digest?: string }

  error.digest = `RSC_REDIRECT;307;${to}`
  throw error
}

/** The layout that declares the intercepted slot, and so renders it. */
const SLOT_OWNER_DEPTH = 2

/** How many times each page's component ran: a reveal runs it zero times. */
const renders: Record<string, number> = {}

/** A page with state a user would be annoyed to lose. */
function Page({ id }: { id: string }) {
  const [value, setValue] = useState('')

  renders[id] = (renders[id] ?? 0) + 1
  // For a test that needs React's state set, not only the element's value:
  // an input event in this DOM does not reach onChange.
  ;((window as unknown as { __setPage?: Record<string, (v: string) => void> }).__setPage ??= {})[id] = setValue

  return (
    <div data-page={id} data-value={value}>
      <input aria-label={id} value={value} onChange={(e) => setValue((e.target as HTMLInputElement).value)} />
    </div>
  )
}

/** Mirrors buildElement: layouts from `from` down, each wrapping a boundary. */
function renderRoute(url: string, from: number): ReactNode {
  const chain = ROUTES[url]
  let element: ReactNode = REDIRECTS[url] ? (
    <Redirects to={REDIRECTS[url]} />
  ) : (
    <>
      <Page id={url} />
      {/* A section of the page itself. */}
      <SlotBoundary name="stats">
        <span data-stats={`first render of ${url}`} />
      </SlotBoundary>
    </>
  )

  for (let i = chain.length - 1; i >= from; i--) {
    element = (
      <div data-layout={chain[i]}>
        {/* The layout that declares the slot renders it, filled with its
            default until something intercepts into it. */}
        {i + 1 === SLOT_OWNER_DEPTH && (
          <SlotBoundary name="modal">
            <span data-slot="default" />
          </SlotBoundary>
        )}
        {/* A section of the docs layout, as a team picker is of a frame. */}
        {chain[i] === 'app/docs/layout' && (
          <SlotBoundary name="teams">
            <span data-teams="first render" />
          </SlotBoundary>
        )}
        <SegmentBoundary depth={i + 1} pageKey={url}>
          {element}
        </SegmentBoundary>
      </div>
    )
  }

  return element
}

// ── A server that speaks the segment protocol ────────────────────────────────

let requests: Array<{ url: string; held: string | null; depth: number }> = []
/** The same requests, each marked when it was a prefetch. */
let asked: string[] = []
/**
 * The depth each navigation actually applied at.
 *
 * A payload that came from the prefetch cache makes no request, so asserting
 * on the last request would be asserting on the prefetch — and would pass
 * whatever the close then did with it.
 */
let applied: Array<{ key: string; depth: number }> = []

function sharedDepth(held: string | null, chain: string[]): number {
  if (!held) return 0

  const heldChain = held.split(',')
  let depth = 0

  for (const [i, component] of chain.entries()) {
    if (heldChain[i] !== component) break
    depth++
  }

  return depth
}

/** Per-url response delay, so a click can be made to overtake an earlier one. */
const delays: Record<string, number> = {}
/** Urls whose next request fails at the network. */
const failNext = new Set<string>()

/**
 * The real one, put back after every test.
 *
 * installServer() replaces a global, and a global left replaced belongs to
 * every test file that runs after this one in the same process — a landmine
 * rather than a leak: the next file to make a real request gets this stand-in,
 * and its failure points anywhere but here.
 */
const realFetch = globalThis.fetch

function installServer() {
  ;(globalThis as { fetch: unknown }).fetch = async (input: unknown, init?: { headers?: Record<string, string> }) => {
    const url = new URL(String(input), 'https://example.test').pathname

    if (delays[url]) await new Promise((r) => setTimeout(r, delays[url]))
    const held = init?.headers?.['X-RSC-Segments'] ?? null
    const chain = ROUTES[url]

    if (!chain) throw new Error(`no route for ${url}`)

    // An interceptor replaces a slot on the layout that declares it, so the
    // render has to reach that layout however much the client already holds.
    const intercepting = init?.headers?.['X-RSC-Intercept'] !== undefined
    const depth = intercepting ? Math.min(sharedDepth(held, chain), SLOT_OWNER_DEPTH) : sharedDepth(held, chain)

    requests.push({ url, held, depth })
    asked.push(init?.headers?.['X-RSC-Prefetch'] === '1' ? `prefetch ${url}` : url)

    // A guarded page the visitor may not see: the host answers the redirect
    // before writing anything, as a header on an empty response.
    if (url === '/guarded') {
      return new Response(null, { status: 204, headers: { 'X-RSC-Redirect': '/a' } })
    }

    // A request that fails once - a connection dropped under a prefetch.
    if (failNext.has(url)) {
      failNext.delete(url)
      throw new TypeError('Failed to fetch')
    }

    // One section asked for again: the section alone, not the page around it.
    const section = init?.headers?.['X-RSC-Revalidate']

    if (section) {
      return new Response(`slot:${section}`, { headers: { 'Content-Type': 'text/x-component' } })
    }

    return new Response(`${url}|${depth}`, {
      headers: {
        'Content-Type': 'text/x-component',
        'X-RSC-Segment-Depth': String(depth),
        'X-RSC-Layouts': chain.join(','),
      },
    })
  }
}

// ── The client, wired the way createViteRscApp wires it ──────────────────────

let container: HTMLElement
let root: ReturnType<typeof createRoot>
let setRootTree: ((tree: ReactNode) => void) | null = null

function Root({ initial }: { initial: ReactNode }) {
  const [tree, setTree] = useState<ReactNode>(initial)

  useEffect(() => {
    setRootTree = setTree
  }, [])

  return tree
}

async function boot(url: string) {
  history.replaceState({}, '', url)

  setDeserializer(async (stream: ReadableStream) => {
    const body = await new Response(stream).text()

    // A host that answers an interception with the interceptor alone marks it
    // as such; everything else is a page at some depth.
    if (body.startsWith('slot:')) return <span data-slot={body.slice(5)} />

    const [page, depth] = body.split('|')

    return renderRoute(page, Number(depth))
  })
  setCallServer(async () => null)

  setNavigateHandler((tree, key, segmentDepth) => {
    applied.push({ key, depth: segmentDepth })

    if (segmentDepth > 0) {
      setSegment(segmentDepth, key, tree as ReactNode)

      return
    }

    clearSegments()
    setRootTree?.(tree as ReactNode)
  })
  setRestoreHandler((key) => restoreSegments(key))
  // What ActivityRoot does for revalidate("all"): the root's tree again, in place.
  setReplaceRootHandler((tree) => setRootTree?.(tree as ReactNode))
  setPrerenderHandler((tree, key, depth) => prerenderSegment(depth, key, tree as ReactNode))
  setHeldHandlers(isHeld, dropHidden)
  ;(window as any).__rsc_navigate = navigate
  setInterceptManifest([{ pattern: '^/deep/item/[^/]+/?$', slot: 'modal' }])
  setHeldLayouts(ROUTES[url])

  await act(async () => {
    root.render(<Root initial={renderRoute(url, 0)} />)
  })
}

/** What the browser's back button does. */
async function back(url: string) {
  await act(async () => {
    await navigate(url, { replace: true, restore: true })
  })
}

async function go(url: string) {
  await act(async () => {
    await navigate(url)
  })
}

/**
 * Retained pages stay in the DOM, so presence is not the question.
 *
 * happy-dom has no layout engine and reports client rects for hidden elements
 * too, so visibility is read from the inline display Activity sets rather than
 * from geometry.
 */
function hidden(el: Element): boolean {
  let node: HTMLElement | null = el as HTMLElement

  while (node && node !== container) {
    if (node.style?.display === 'none') return true
    node = node.parentElement
  }

  return false
}

function visiblePage(): string | null {
  const shown = [...container.querySelectorAll('[data-page]')].find((el) => !hidden(el))

  return shown?.getAttribute('data-page') ?? null
}

function field(id: string): HTMLInputElement | null {
  return (
    [...container.querySelectorAll<HTMLInputElement>(`input[aria-label="${id}"]`)].find((el) => !hidden(el)) ?? null
  )
}

async function type(id: string, value: string) {
  const el = field(id)!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!

  await act(async () => {
    setter.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  clearSegments()
  requests = []
  asked = []
  applied = []
  for (const url of Object.keys(delays)) delete delays[url]
  failNext.clear()
  installServer()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  clearSegments()
  setRootTree = null
  ;(globalThis as { fetch: unknown }).fetch = realFetch
})

// ── The journeys ─────────────────────────────────────────────────────────────

describe('moving between pages under the same layouts', () => {
  test('sends only the page and leaves the layouts mounted', async () => {
    await boot('/a')
    await go('/b')

    expect(requests.at(-1)).toMatchObject({ url: '/b', depth: 2 })
    expect(visiblePage()).toBe('/b')
    // The chrome above the boundary was never resent, so it is still the
    // element that was hydrated.
    expect(container.querySelector('[data-layout="app/layout"]')).not.toBeNull()
  })

  test('going back restores the page with what was typed, and asks for nothing', async () => {
    await boot('/a')
    await type('/a', 'half-written')
    await go('/b')

    const before = requests.length
    await back('/a')

    expect(requests.length).toBe(before)
    expect(visiblePage()).toBe('/a')
    expect(field('/a')!.value).toBe('half-written')
  })
})

describe('a section with a layout of its own', () => {
  test('is still only sent from the layout that differs', async () => {
    await boot('/a')
    await go('/deep')

    // Two layouts shared of three: the payload starts at the third.
    expect(requests.at(-1)).toMatchObject({ url: '/deep', depth: 2 })
    expect(visiblePage()).toBe('/deep')
  })

  test('going back to a shallower page keeps its state', async () => {
    // The reported bug: the deeper section adds a boundary the shallower page
    // never had, and returning refused to restore because of it.
    await boot('/a')
    await type('/a', 'still here')
    await go('/deep')

    const before = requests.length
    await back('/a')

    expect(requests.length).toBe(before)
    expect(visiblePage()).toBe('/a')
    expect(field('/a')!.value).toBe('still here')
  })

  test('and can be returned to afterwards', async () => {
    await boot('/a')
    await go('/deep')
    await back('/a')
    await back('/deep')

    expect(visiblePage()).toBe('/deep')
  })

  test('a link from the shallower page, revealed, claims only its own layouts', async () => {
    // The demo's freeze: home, a category, back to home, another category -
    // and the url changed while the page did not. The reveal left the chain
    // the category had claimed in place, so the next request said the
    // category's layout was still mounted; the server sent the page alone,
    // and it was applied to a boundary inside the hidden category.
    await boot('/a')
    await go('/deep')
    await back('/a')
    await go('/deep/two')

    expect(requests.at(-1)).toMatchObject({ url: '/deep/two', held: 'app/layout,app/docs/layout', depth: 2 })
    expect(visiblePage()).toBe('/deep/two')
  })

  test('revealed by a link rather than the back button, the same', async () => {
    await boot('/a')
    await go('/deep')
    await go('/a')
    await go('/deep/two')

    expect(requests.at(-1)).toMatchObject({ url: '/deep/two', depth: 2 })
    expect(visiblePage()).toBe('/deep/two')
  })

  test('a prefetch from the revealed page is rendered against its layouts', async () => {
    await boot('/a')
    await go('/deep')
    await back('/a')
    await act(async () => {
      await prefetch('/deep/two')
    })

    expect(requests.at(-1)).toMatchObject({ url: '/deep/two', held: 'app/layout,app/docs/layout', depth: 2 })

    await go('/deep/two')

    expect(visiblePage()).toBe('/deep/two')
  })
})

describe('what an action re-rendered, landing after a tap that left the page', () => {
  test('is not put under the url that is showing now; that page is asked for again', async () => {
    // Add to cart, then the brand link at once: the home page showed, and
    // a second later the product was back under "/".
    await boot('/a')
    await go('/b')

    const before = requests.length

    await act(async () => {
      applyRevalidations('/a', { all: <div data-page="/a-again" /> })
    })

    expect(container.querySelector('[data-page="/a-again"]')).toBeNull()
    expect(visiblePage()).toBe('/b')
    // The page on screen was fetched before the write: fetched again, whole.
    expect(requests.slice(before)).toMatchObject([{ url: '/b', held: null, depth: 0 }])
  })

  test('is put on screen when the page is the one it was rendered for', async () => {
    await boot('/a')
    await go('/b')

    const before = requests.length

    await act(async () => {
      applyRevalidations('/b', { page: <div data-page="/b-again" /> })
    })

    expect(visiblePage()).toBe('/b-again')
    expect(requests.length).toBe(before)
  })

  test('a modal opened over the page since does not count as leaving it', async () => {
    await boot('/a')
    await go('/deep')
    await go('/deep/item/1')

    const before = requests.length

    await act(async () => {
      applyRevalidations('/deep', { page: <div data-page="/deep-again" /> })
    })

    expect(requests.length).toBe(before)
    expect(container.querySelector('[data-page="/deep-again"]')).not.toBeNull()
  })
})

describe('a section an action re-rendered', () => {
  const shown = (attr: string) =>
    [...container.querySelectorAll(`[${attr}]`)].filter((el) => !hidden(el)).map((el) => el.getAttribute(attr))

  // From an ordinary navigation: the router's own state outlives a test, and
  // one that ended over an interception would make the first navigation here
  // a close - which empties every slot, as it should.
  async function onA() {
    await boot('/b')
    await go('/a')
  }

  test('in a layout that stays mounted, survives a visit to a sibling page', async () => {
    // A team rename re-renders the frame's picker, then the form visits the
    // team's new address. Emptied by that navigation, the picker went back
    // to the frame's first render - the old name.
    await onA()
    await act(async () => {
      applyRevalidations('/a', { teams: <span data-teams="renamed" /> })
    })
    expect(shown('data-teams')).toEqual(['renamed'])

    await go('/b')

    expect(visiblePage()).toBe('/b')
    expect(requests.at(-1)?.depth).toBe(2)
    expect(shown('data-teams')).toEqual(['renamed'])
  })

  test('in the page being left, is cleared as before', async () => {
    await onA()
    await act(async () => {
      applyRevalidations('/a', { stats: <span data-stats="refreshed" /> })
    })
    expect(shown('data-stats')).toEqual(['refreshed'])

    await go('/b')

    expect(shown('data-stats')).toEqual(['first render of /b'])
  })

  test('in a layout the navigation replaces, is cleared with it', async () => {
    await onA()
    await act(async () => {
      applyRevalidations('/a', { teams: <span data-teams="renamed" /> })
    })

    // Shares only the root: the docs layout is rendered again, and its
    // section with it - by its own render, not what the action left.
    await go('/other')
    expect(requests.at(-1)?.depth).toBe(1)
    await go('/a')

    expect(requests.at(-1)?.depth).toBe(1)
    expect(shown('data-teams')).toEqual(['first render'])
  })
})

describe('the brand link after a mutation', () => {
  test('fetches the home page rather than revealing the layout entry keyed by it', async () => {
    // A document loaded at home seeds every boundary under "/". Below the
    // root layout the entry stays active through every navigation - it is
    // the layout's - and after the action's re-render in place its tree is
    // the product's document. "/" must not be found held there.
    await boot('/a')
    await go('/b')
    await act(async () => {
      dropHidden()
      applyRevalidated('all', renderRoute('/b', 0))
    })

    const before = requests.length
    await go('/a')

    expect(visiblePage()).toBe('/a')
    expect(requests.slice(before)).toMatchObject([{ url: '/a' }])
  })
})

describe('a section sharing only the root layout', () => {
  test('is sent from the layout that differs, not as a whole document', async () => {
    await boot('/a')
    await go('/other')

    expect(requests.at(-1)).toMatchObject({ url: '/other', depth: 1 })
    expect(visiblePage()).toBe('/other')
  })
})

describe('a prefetched navigation', () => {
  test('renders with its layouts, not as a bare page', async () => {
    // A prefetch goes out with the chain held, so it comes back partial. Losing
    // that depth on the cache hit replaced the root with a page that had no
    // layouts — content on a blank screen, and only after a hover.
    await boot('/a')

    await act(async () => {
      prefetch('/b')
      await new Promise((r) => setTimeout(r, 0))
    })

    const afterPrefetch = requests.length
    await go('/b')

    // Served from cache: no second request.
    expect(requests.length).toBe(afterPrefetch)
    expect(visiblePage()).toBe('/b')
    expect(container.querySelector('[data-layout="app/layout"]')).not.toBeNull()
  })

  test('is refetched when the held chain has moved on since', async () => {
    await boot('/a')

    await act(async () => {
      prefetch('/b')
      await new Promise((r) => setTimeout(r, 0))
    })

    // Go somewhere with a different chain first: the cached partial was
    // rendered against the old one and no longer composes.
    await go('/other')

    const before = requests.length
    await go('/b')

    expect(requests.length).toBeGreaterThan(before)
    expect(visiblePage()).toBe('/b')
  })
})

describe('a prefetched page, after moving somewhere with other layouts', () => {
  async function kept(url: string, intent = false) {
    await act(async () => {
      prefetch(url, undefined, intent)
      await new Promise((r) => setTimeout(r, 10))
    })
  }

  test('is still used when the two share as many layouts as it was rendered below', async () => {
    await boot('/a')
    await kept('/other')
    // Into a section with a layout of its own: /other still shares the root alone.
    await go('/deep')

    const before = requests.length
    await go('/other')

    expect(requests.length).toBe(before)
    expect(applied.at(-1)).toMatchObject({ depth: 1 })
    expect(visiblePage()).toBe('/other')
    expect([...container.querySelectorAll('[data-layout="app/other/layout"]')].some((el) => !hidden(el))).toBe(true)
  })

  test('is not used when that would rebuild a layout now on screen', async () => {
    await boot('/a')
    await kept('/deep/two')
    await go('/deep')
    await go('/deep/two')

    // The page alone, asked for again: not the section around it a second time.
    expect(requests.at(-1)).toMatchObject({ url: '/deep/two', depth: 3 })
    expect(applied.at(-1)).toMatchObject({ depth: 3 })
  })

  test('is not used when a layout it needs is gone', async () => {
    await boot('/a')
    await kept('/b')
    await go('/other')
    await go('/b')

    expect(applied.at(-1)).toMatchObject({ depth: 1 })
    expect(visiblePage()).toBe('/b')
    expect([...container.querySelectorAll('[data-layout="app/docs/layout"]')].some((el) => !hidden(el))).toBe(true)
  })

  test('does not keep the link from being fetched once it no longer fits', async () => {
    await boot('/a')
    await kept('/deep/two')
    await go('/deep')
    await kept('/deep/two', true)

    const before = requests.length
    await go('/deep/two')

    expect(requests.length).toBe(before)
    expect(visiblePage()).toBe('/deep/two')
  })
})

describe('opening and leaving an intercepted view', () => {
  test('the interceptor is rendered by the layout that declares its slot', async () => {
    await boot('/deep')
    await go('/deep/item/1')

    // Not the deepest shared layout: the one that owns the slot.
    expect(requests.at(-1)).toMatchObject({ url: '/deep/item/1', depth: SLOT_OWNER_DEPTH })
  })

  test('leaving it re-renders that layout, so the slot can empty again', async () => {
    // Claiming the whole chain would replace only the page below the layout,
    // leaving the interceptor in its slot — the modal stayed open over the
    // page behind it while the URL had already changed.
    await boot('/deep')
    await go('/deep/item/1')
    await go('/deep')

    const leaving = requests.at(-1)!

    expect(leaving.url).toBe('/deep')
    expect(leaving.depth).toBeLessThanOrEqual(SLOT_OWNER_DEPTH)
    // The claim itself is what forces it: fewer layouts than are mounted.
    expect(leaving.held!.split(',').length).toBeLessThanOrEqual(SLOT_OWNER_DEPTH)
  })

  test('an ordinary navigation afterwards claims the whole chain again', async () => {
    await boot('/deep')
    await go('/deep/item/1')
    await go('/deep')
    await go('/deep/item/1')
    await go('/deep')

    // The narrowing applies to leaving an interception, not to everything after.
    expect(requests.at(-1)!.held!.split(',').length).toBeLessThanOrEqual(SLOT_OWNER_DEPTH)
  })

  test('a link hovered inside the modal does not defeat the close', async () => {
    // A pointer hovers Close before clicking it, which a scripted click never
    // does. The prefetch has to be recorded against the chain the close will
    // claim, not the one mounted — otherwise reusing it skips the layout
    // holding the modal and the URL changes with the modal still over the page.
    //
    // Asserted on the depth applied rather than the last request: the close
    // reuses the prefetch and issues none, so the last request is the
    // prefetch's and would pass whatever the close did with it.
    await boot('/deep')
    await go('/deep/item/1')

    await act(async () => {
      prefetch('/deep')
      await new Promise((r) => setTimeout(r, 0))
    })

    await go('/deep')

    expect(applied.at(-1)!.depth).toBeLessThanOrEqual(SLOT_OWNER_DEPTH)
  })

  test('and the prefetch it fired is not simply thrown away', async () => {
    // The close claims fewer layouts than are held, so a prefetch recorded
    // against the held chain can never match and the payload is refetched from
    // scratch — a request made, paid for, and discarded every time, on the one
    // navigation a modal guarantees the user will make.
    await boot('/deep')
    await go('/deep/item/1')

    const before = requests.length

    await act(async () => {
      prefetch('/deep')
      await new Promise((r) => setTimeout(r, 0))
    })

    await go('/deep')

    expect(requests.length - before).toBe(1)
  })
})

describe('a route with its own root layout', () => {
  test('is sent as a whole document, since nothing is shared', async () => {
    await boot('/a')
    await go('/marketing')

    expect(requests.at(-1)).toMatchObject({ url: '/marketing', depth: 0 })
    expect(visiblePage()).toBe('/marketing')
  })

  test('renders through the router with no special handling', async () => {
    // Nothing has to know the route ships no JS of its own: a visitor already
    // inside the app has the runtime loaded, and a depth-0 payload replaces the
    // root the way any other whole document would. The saving is for someone
    // landing on it directly, who downloads none of it.
    await boot('/a')
    await go('/marketing')

    expect(container.querySelector('[data-layout="app/(marketing)/layout"]')).not.toBeNull()
    expect(container.querySelector('[data-layout="app/layout"]')).toBeNull()
  })

  test('and can be navigated back out of', async () => {
    await boot('/a')
    await go('/marketing')
    await go('/a')

    expect(visiblePage()).toBe('/a')
  })
})

describe('asking for the page again', () => {
  test('re-renders the page and leaves the layouts mounted', async () => {
    // The cheap form: what is already on screen above the page stays, so the
    // server only has to produce what changed.
    await boot('/a')
    await go('/b')

    const before = requests.length
    await act(async () => {
      await refresh()
    })

    const asked = requests.at(-1)!

    expect(requests.length).toBe(before + 1)
    expect(asked.url).toBe('/b')
    expect(asked.held!.split(',')).toEqual(ROUTES['/b'])
  })

  test('adds no history entry, because you have not gone anywhere', async () => {
    await boot('/a')
    await go('/b')

    const entries = history.length
    await act(async () => {
      await refresh()
    })

    expect(history.length).toBe(entries)
    expect(window.location.pathname).toBe('/b')
  })

  test('ignores a prefetched copy, since that is what the server said before', async () => {
    // Refreshing is a request for what is true now. Serving it from the cache
    // would answer with the very thing being refreshed.
    await boot('/a')

    await act(async () => {
      prefetch('/a')
      await new Promise((r) => setTimeout(r, 0))
    })

    const afterPrefetch = requests.length
    await act(async () => {
      await refresh()
    })

    expect(requests.length).toBe(afterPrefetch + 1)
  })

  test('one section leaves the pages held behind this one, and what was prefetched', async () => {
    // A section polled or watched for changes refreshes on every tick. Each
    // tick dropping every kept page made back() a fetch and a lost form on any
    // page with a live table, and threw away what a hover had just prefetched.
    await boot('/a')
    await type('/a', 'half-written')
    await go('/b')

    await act(async () => {
      prefetch('/other')
      await new Promise((r) => setTimeout(r, 0))
    })

    await act(async () => {
      await refresh('stats')
    })

    const before = requests.length

    await back('/a')

    expect(requests.length).toBe(before)
    expect(visiblePage()).toBe('/a')
    expect(field('/a')!.value).toBe('half-written')

    await go('/other')

    expect(requests.length).toBe(before)
  })

  test('full gives up the chain, so the layouts are re-rendered too', async () => {
    // A count in a layout does not move on an ordinary refresh — the layout
    // was never asked for. This is how you ask.
    await boot('/a')
    await go('/b')

    await act(async () => {
      await refresh('all')
    })

    const asked = requests.at(-1)!

    expect(asked.held).toBeNull()
    expect(asked.depth).toBe(0)
  })

  test('an action that redirected keeps the layouts it holds, as a link does', async () => {
    // Most redirects change nothing a layout reads: save, then the list.
    await boot('/a')
    await go('/b')

    const before = history.length

    await act(async () => {
      await followActionRedirect('/deep')
    })

    expect(requests.at(-1)!.url).toBe('/deep')
    expect(requests.at(-1)!.held).not.toBeNull()
    expect(window.location.pathname).toBe('/deep')
    // The form's entry is replaced: Back does not return to it.
    expect(history.length).toBe(before)
  })

  test('one that revalidated asks for the destination whole, layouts included', async () => {
    // revalidate('all') then redirect() - a team switch, whose name is in the
    // layout. The revalidation used to be dropped with the redirect.
    await boot('/a')
    await go('/b')

    await act(async () => {
      await followActionRedirect('/deep', ['all'])
    })

    expect(requests.at(-1)).toMatchObject({ url: '/deep', held: null, depth: 0 })
  })

  test('a named section counts, since it can live in a layout; the page alone does not', async () => {
    await boot('/a')
    await go('/b')

    await act(async () => {
      await followActionRedirect('/deep', ['page'])
    })
    expect(requests.at(-1)!.held).not.toBeNull()

    await act(async () => {
      await followActionRedirect('/b', ['cart'])
    })
    expect(requests.at(-1)!.held).toBeNull()
  })

  test('back() to the page it was posted from keeps the reader where they were', async () => {
    // Regenerating recovery codes halfway down the security settings answered
    // back(), and the page jumped to the top. Laravel's own kit keeps the
    // scroll there; a redirect to the page already on screen is a refresh.
    await boot('/a')
    await go('/b')

    const scrolls: unknown[][] = []
    const original = window.scrollTo
    window.scrollTo = ((...args: unknown[]) => void scrolls.push(args)) as typeof window.scrollTo

    try {
      await act(async () => {
        await followActionRedirect('/b')
        await new Promise((resolve) => setTimeout(resolve, 50))
      })

      expect(scrolls).not.toContainEqual([0, 0])

      // Anywhere else starts at the top, as a navigation does.
      await act(async () => {
        await followActionRedirect('/deep')
        await new Promise((resolve) => setTimeout(resolve, 50))
      })

      expect(scrolls).toContainEqual([0, 0])
    } finally {
      window.scrollTo = original
    }
  })

  test('a link after it holds the layouts again', async () => {
    await boot('/a')
    await go('/b')

    await act(async () => {
      await followActionRedirect('/deep', ['all'])
    })
    await go('/b')

    expect(requests.at(-1)!.held).not.toBeNull()
  })

  test('a full refresh keeps you on the same url', async () => {
    await boot('/a')
    await go('/deep')

    await act(async () => {
      await refresh('all')
    })

    expect(window.location.pathname).toBe('/deep')
  })
})

// ── The same journeys, on a host that answers no headers ─────────────────────

describe('a site served as files', () => {
  /**
   * A file server. It has no idea what the client already holds, so it sends
   * no X-RSC-Segment-Depth and no X-RSC-Layouts — the client has to work both
   * out from the table the build inlined, and ask for the right file by name.
   */
  function installFileServer() {
    ;(globalThis as { fetch: unknown }).fetch = async (input: unknown) => {
      const path = new URL(String(input), 'https://example.test').pathname
      const match = /^(.*)\/index(?:\.seg(\d+))?\.rsc$/.exec(path)

      if (!match) throw new Error(`not a payload url: ${path}`)

      const url = match[1] || '/'
      const depth = match[2] ? Number(match[2]) : 0

      if (!ROUTES[url]) throw new Error(`no route for ${url}`)

      requests.push({ url, held: null, depth })

      // Deliberately bare: a file server sets no protocol headers at all.
      return new Response(`${url}|${depth}`, { headers: { 'Content-Type': 'text/x-component' } })
    }
  }

  const table = Object.entries(ROUTES).map(([url, layouts]) => ({
    segments: url
      .split('/')
      .filter(Boolean)
      .map((value) => ({ type: 'static' as const, value })),
    layouts,
  }))

  beforeEach(() => {
    installFileServer()
    setStaticPayloads('index.rsc')
    setStaticRoutes(table as never)
  })

  afterEach(() => {
    setStaticPayloads(null)
    setStaticRoutes([] as never)
  })

  test('asks for the variant matching what it already holds', async () => {
    // /a and /b share both layouts, so only the page changed. Asking for the
    // whole document instead replaces the root — and replacing the root on a
    // document-rooted app unmounts everything retained behind it.
    await boot('/a')
    requests = []

    await go('/b')

    expect(requests).toEqual([{ url: '/b', held: null, depth: 2 }])
    expect(applied.at(-1)).toMatchObject({ depth: 2 })
  })

  test('and asks for the whole document when it shares nothing', async () => {
    await boot('/a')
    requests = []

    await go('/marketing')

    expect(requests).toEqual([{ url: '/marketing', held: null, depth: 0 }])
  })

  test('keeps a half-typed page across a navigation and back', async () => {
    // The whole point of the depth variants: without them every navigation is
    // a whole document, and going back rebuilds the page instead of revealing
    // it.
    await boot('/a')

    const field = container.querySelector('input[aria-label="/a"]') as HTMLInputElement

    await act(async () => {
      field.value = 'half typed'
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await go('/b')
    await back('/a')

    const returned = container.querySelector('input[aria-label="/a"]') as HTMLInputElement

    expect(returned.value).toBe('half typed')
    expect(hidden(returned)).toBe(false)
  })

  test('a hovered link does not poison the click that follows', async () => {
    // A prefetch is fetched against one chain and applied later. With no
    // headers to read, an entry that forgets which depth it asked for claims
    // a segment is a whole document — and rendering a layout-less page as the
    // document root does not warn, it hangs.
    await boot('/a')
    requests = []

    await act(async () => {
      prefetch('/b')
    })

    await go('/b')

    expect(applied.at(-1)).toMatchObject({ depth: 2 })
  })

  test.each([
    ['its 404 page', 404, 'text/html; charset=utf-8'],
    ['an empty 404', 404, null],
    ['a page of its own', 200, 'text/html'],
  ])('a link to a missing page, answered with %s, loads the document', async (_, status, type) => {
    // Decoded as a payload it failed, and the click did nothing at all.
    ;(globalThis as { fetch: unknown }).fetch = async () =>
      new Response('<p>nothing here</p>', { status, headers: type ? { 'Content-Type': type } : {} })

    const loads: string[] = []
    const onLoad = (event: Event) => loads.push((event as CustomEvent<{ url: string }>).detail.url)

    window.addEventListener('rsc-kit:document-load', onLoad)

    try {
      await boot('/a')
      await go('/gone')
      expect(loads).toEqual(['/gone'])

      // And the same after a prefetch, whose answer is not kept for the click.
      await boot('/a')
      await act(async () => {
        prefetch('/gone-too')
      })
      await go('/gone-too')
      expect(loads).toEqual(['/gone', '/gone-too'])
    } finally {
      window.removeEventListener('rsc-kit:document-load', onLoad)
    }
  })
})

// ── A host that answers an interception with the interceptor alone ───────────

describe('an interception that only fills the slot', () => {
  /**
   * Answers an intercepted request with the interceptor and nothing else,
   * saying so with the header that names the region.
   *
   * Re-rendering the page underneath would put the modal on screen at the
   * cost of rebuilding everything below the layout that owns the slot — so
   * opening a modal from a half-filled form throws the form away.
   */
  function installSlotHost() {
    ;(globalThis as { fetch: unknown }).fetch = async (input: unknown, init?: { headers?: Record<string, string> }) => {
      const url = new URL(String(input), 'https://example.test').pathname
      const slot = init?.headers?.['X-RSC-Intercept']
      const held = init?.headers?.['X-RSC-Segments'] ?? null

      requests.push({ url, held, depth: slot ? -1 : sharedDepth(held, ROUTES[url]) })

      if (slot) {
        return new Response(`slot:${url}`, {
          headers: { 'Content-Type': 'text/x-component', 'X-RSC-Revalidate': slot },
        })
      }

      const depth = sharedDepth(held, ROUTES[url])

      return new Response(`${url}|${depth}`, {
        headers: {
          'Content-Type': 'text/x-component',
          'X-RSC-Segment-Depth': String(depth),
          'X-RSC-Layouts': ROUTES[url].join(','),
        },
      })
    }
  }

  beforeEach(() => {
    installSlotHost()
  })

  test('leaves the page underneath exactly as it was', async () => {
    // The whole point. The page was never replaced, so what the user typed
    // into it is still there behind the modal.
    await boot('/deep')

    const field = container.querySelector('input[aria-label="/deep"]') as HTMLInputElement

    await act(async () => {
      field.value = 'half typed'
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await go('/deep/item/1')

    const still = container.querySelector('input[aria-label="/deep"]') as HTMLInputElement

    expect(still.value).toBe('half typed')
    expect(hidden(still)).toBe(false)
  })

  test('and puts the interceptor in the slot', async () => {
    await boot('/deep')
    await go('/deep/item/1')

    expect(container.querySelector('[data-slot="/deep/item/1"]')).not.toBeNull()
    expect(container.querySelector('[data-slot="default"]')).toBeNull()
  })

  test('closing it asks the server for nothing at all', async () => {
    // The page underneath never left, so closing is a matter of emptying the
    // slot. Fetching here would rebuild a page that is already on screen.
    await boot('/deep')
    await go('/deep/item/1')
    requests = []

    await go('/deep')

    expect(requests).toEqual([])
    expect(container.querySelector('[data-slot="default"]')).not.toBeNull()
  })

  test('and what was typed is still there after closing', async () => {
    await boot('/deep')

    const field = container.querySelector('input[aria-label="/deep"]') as HTMLInputElement

    await act(async () => {
      field.value = 'survives the modal'
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await go('/deep/item/1')
    await go('/deep')

    const returned = container.querySelector('input[aria-label="/deep"]') as HTMLInputElement

    expect(returned.value).toBe('survives the modal')
  })

  test('a hovered modal link still opens as a modal when clicked', async () => {
    // A prefetch is a real request and comes back as the interceptor alone.
    // An entry that forgets which region it holds is applied as a whole
    // document, and the modal renders *as* the page with nothing around it.
    // Only after a hover, which is why a scripted click never finds it.
    await boot('/deep')

    await act(async () => {
      prefetch('/deep/item/1')
    })

    await go('/deep/item/1')

    // The page it opened over is still there, and the interceptor is in the
    // slot rather than standing in for the whole page.
    expect(container.querySelector('input[aria-label="/deep"]')).not.toBeNull()
    expect(container.querySelector('[data-slot="/deep/item/1"]')).not.toBeNull()
  })

  test('and still does when the click beats the prefetch', async () => {
    // The prefetch fills in what its payload is when the response lands, and a
    // click can land first. Reading that before it settles leaves the entry
    // saying "whole document", so the modal renders as the page — which is
    // what a real hover-then-click does and an awaited prefetch never does.
    await boot('/deep')

    // Deliberately not awaited: still in flight when the navigation starts.
    prefetch('/deep/item/1')

    await go('/deep/item/1')

    expect(container.querySelector('input[aria-label="/deep"]')).not.toBeNull()
    expect(container.querySelector('[data-slot="/deep/item/1"]')).not.toBeNull()
  })

  test('leaving to somewhere else is an ordinary navigation', async () => {
    // Only the url the modal was opened over is free to return to; anything
    // else still has to be fetched, and the slot still has to empty.
    await boot('/deep')
    await go('/deep/item/1')
    requests = []

    await go('/other')

    expect(requests.map((r) => r.url)).toEqual(['/other'])
    expect(container.querySelector('[data-slot="/deep/item/1"]')).toBeNull()
  })
})

describe('two links clicked in quick succession', () => {
  // The url and the page are set from two different places — history.pushState
  // here, the tree through the boundary store — and a click that overtakes an
  // earlier one has to leave both describing the same page. Getting it wrong
  // is not a crash: the page is right and the address bar names the other one,
  // or the reverse, and only the person looking at it can tell.

  test('the second click wins both the url and the page', async () => {
    await boot('/a')

    // The first answer is slow enough that the second overtakes it.
    delays['/other'] = 40

    const slow = navigate('/other')
    const fast = navigate('/b')

    await act(async () => {
      await Promise.allSettled([slow, fast])
      // Past the slow response's arrival, so a late apply would have happened.
      await new Promise((r) => setTimeout(r, 80))
    })

    expect(visiblePage()).toBe('/b')
    expect(window.location.pathname).toBe('/b')
  })

  test('and the same when the second is the slow one', async () => {
    await boot('/a')

    delays['/b'] = 40

    const first = navigate('/other')
    const second = navigate('/b')

    await act(async () => {
      await Promise.allSettled([first, second])
      await new Promise((r) => setTimeout(r, 80))
    })

    expect(visiblePage()).toBe('/b')
    expect(window.location.pathname).toBe('/b')
  })

  test('a prefetched second click does not lose to a slow first', async () => {
    // The shape a pointer produces: hovering the second link prefetches it, so
    // its tree is in hand and resolves immediately while the first is still on
    // the wire. Nothing in the cache path touches the abort signal.
    await boot('/a')

    await act(async () => {
      prefetch('/b')
      await new Promise((r) => setTimeout(r, 10))
    })

    delays['/other'] = 40

    const slow = navigate('/other')
    const cached = navigate('/b')

    await act(async () => {
      await Promise.allSettled([slow, cached])
      await new Promise((r) => setTimeout(r, 80))
    })

    expect(visiblePage()).toBe('/b')
    expect(window.location.pathname).toBe('/b')
  })
})

describe('a navigation overtaken by another', () => {
  test('ends quietly when its payload fails to decode after the abort, and the second one shows', async () => {
    // Two navigations in a row - a menu that fired its action twice, a click
    // before the last one settled. The first is aborted; the decoder reports
    // the aborted request as a failure of the payload. It must not reject
    // out of navigate(), and it must not touch what the second one showed.
    await boot('/a')

    delays['/other'] = 40

    setDeserializer(async (stream: ReadableStream) => {
      const body = await new Response(stream).text()
      const [page, depth] = body.split('|')

      // The overtaken one: what the Flight client throws when the request
      // it was reading from was aborted under it.
      if (page === '/other') throw new Error('The operation was aborted.')

      return renderRoute(page, Number(depth))
    })

    const settled: string[] = []

    await act(async () => {
      const first = navigate('/other').then(
        () => settled.push('resolved'),
        () => settled.push('rejected'),
      )

      await navigate('/b')
      await first
    })

    expect(settled).toEqual(['resolved'])
    expect(visiblePage()).toBe('/b')
    expect(container.querySelector('[data-layout="app/layout"]')).not.toBeNull()
  })
})

describe('a page that redirects from inside a boundary', () => {
  test('lands on the destination, rendered in full', async () => {
    // The redirect arrives as the row's error; the boundary that catches it
    // performs the navigation, one document hop. The port's report: it did,
    // and landed on a hollow page - sidebar and breadcrumb, an empty main -
    // because the boundary that caught the redirect kept rendering nothing
    // once the destination's segment arrived underneath it.
    const quiet = console.error

    console.error = () => {}

    try {
      await boot('/refuses')
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
    } finally {
      console.error = quiet
    }

    expect(requests.at(-1)).toMatchObject({ url: '/a', depth: 2 })
    expect(location.pathname).toBe('/a')
    expect(visiblePage()).toBe('/a')
    expect(field('/a')).not.toBeNull()

    // The refusing page is kept behind the destination, and keeps throwing
    // when React pre-renders it there. That must not catch as a second
    // redirect: the page stays, and nothing is asked for again.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100))
    })

    expect(visiblePage()).toBe('/a')
    expect(requests.filter((r) => r.url === '/a')).toHaveLength(1)
  })

  test('the destination gets its own state, and a link back into the refusing page redirects again', async () => {
    const quiet = console.error

    console.error = () => {}

    try {
      await boot('/refuses')
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
      await type('/a', 'kept')
      await go('/refuses')
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
    } finally {
      console.error = quiet
    }

    expect(location.pathname).toBe('/a')
    expect(visiblePage()).toBe('/a')
    expect(field('/a')?.value).toBe('kept')
  })
})

describe('a link tapped while its prefetch is in flight', () => {
  // On a phone the touchstart prefetches with no delay and the click lands
  // 100-300 ms later - the length of a round trip - so the navigation takes
  // the prefetch's entry and awaits its tree. The port's report: a tapped
  // link to a guarded page, url changed, root unmounted, nothing in the
  // console. The prefetch had landed on a redirect and resolved null, and
  // null was committed as the page.
  test('follows the redirect the prefetch landed on', async () => {
    await boot('/b')
    delays['/guarded'] = 30

    prefetch('/guarded')
    await go('/guarded')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60))
    })

    expect(location.pathname).toBe('/a')
    expect(visiblePage()).toBe('/a')
    // The guard asked again, for real, so what it writes - where to come
    // back to - sticks; the destination is the one the prefetch warmed.
    expect(asked).toEqual(['prefetch /guarded', 'prefetch /a', '/guarded'])
  })

  test('a prefetch that landed on a redirect prefetches the destination, and the tap asks only the guard', async () => {
    // Every "Sign in" on a landing page points at the guarded app, and a
    // signed-out visitor is sent to /login. The link is prefetched as it
    // scrolls into view, the guard answers with the redirect, and until now
    // that was thrown away: the tap paid the guard's round trip and the
    // destination's, in sequence - the two slowest things a phone does.
    await boot('/b')
    const pushes: string[] = []
    const realPush = history.pushState.bind(history)
    const realReplace = history.replaceState.bind(history)

    history.pushState = (state, unused, url) => {
      pushes.push('push ' + url)
      realPush(state, unused, url)
    }
    history.replaceState = (state, unused, url) => {
      // One without a url keeps the entry, and writes where it was scrolled.
      if (url) pushes.push('replace ' + url)
      realReplace(state, unused, url)
    }

    try {
      prefetch('/guarded')
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30))
      })

      // The guard's answer and the destination, both here before the tap.
      expect(requests.map((r) => r.url)).toEqual(['/guarded', '/a'])

      await go('/guarded')

      // A guard that redirects writes too: Laravel's password.confirm stores
      // the page to come back to, and a prefetch's writes are put back as
      // they were. Followed from the prefetch, a visitor who confirmed their
      // password landed on the dashboard. So the tap asks the guard, which
      // answers before rendering, and takes the destination already here.
      expect(asked).toEqual(['prefetch /guarded', 'prefetch /a', '/guarded'])
      expect(location.pathname).toBe('/a')
      expect(visiblePage()).toBe('/a')
      // Pushed, not replaced: the guarded url was never a history entry, so
      // the destination is a new one and Back returns to where the tap was.
      expect(pushes).toEqual(['push /a'])
    } finally {
      history.pushState = realPush
      history.replaceState = realReplace
    }
  })

  test('asks again when the prefetch failed', async () => {
    await boot('/b')
    delays['/a'] = 30
    failNext.add('/a')

    prefetch('/a')
    await go('/a')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60))
    })

    expect(location.pathname).toBe('/a')
    expect(visiblePage()).toBe('/a')
    expect(requests.map((r) => r.url)).toEqual(['/a', '/a'])
  })
})

describe('what a navigation leaves on the timeline', () => {
  test('a start mark at the click, one when the payload is decoded, and a measure to the commit', async () => {
    // "Slow on my phone" needs a number, and the one it needs - the tap to
    // the page on screen, and where inside it the time went - is not one a
    // network panel shows. The User Timing API is what every browser's
    // Performance panel draws, and what a console can read back.
    performance.clearMarks()
    performance.clearMeasures()

    await boot('/a')
    await go('/b')

    const names = performance.getEntriesByType('mark').map((m) => m.name)

    expect(names).toContain('rsc-kit:navigate:start')
    expect(names).toContain('rsc-kit:navigate:decoded')
    expect(names).toContain('rsc-kit:navigate:applied')

    const measures = performance.getEntriesByName('rsc-kit:navigate')

    expect(measures).toHaveLength(1)
    expect(measures[0]!.duration).toBeGreaterThanOrEqual(0)
  })

  test('a held page revealed is measured too, and a navigation each', async () => {
    performance.clearMarks()
    performance.clearMeasures()

    await boot('/a')
    await go('/b')
    await back('/a')

    expect(performance.getEntriesByName('rsc-kit:navigate')).toHaveLength(2)
  })
})

describe('a page rendered before the click', () => {
  // On an iPhone with the payload and chunks already there, a first visit to
  // the landing page was 107 ms from tap to paint, 87 of them rendering; a
  // page still held from a visit before was 15 ms. The render is the page's
  // size on the phone's CPU. A touch leads its click by 100-300 ms, so the
  // render is done then, hidden, and the click reveals it.

  test('a touch renders the page hidden; the click reveals it without rendering again', async () => {
    await boot('/a')
    for (const k of Object.keys(renders)) delete renders[k]

    // What a touchstart on the link does.
    prefetch('/b', undefined, true)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })

    expect(isPrerendered(2, '/b')).toBe(true)
    expect(renders['/b']).toBe(1)
    expect(visiblePage()).toBe('/a')
    // Hidden, not shown: the visitor has not gone anywhere.
    expect(location.pathname).toBe('/a')

    await go('/b')

    expect(visiblePage()).toBe('/b')
    expect(location.pathname).toBe('/b')
    // The click was a flip. Same tree, same element: React bailed out of the
    // subtree and the page component did not run again.
    expect(renders['/b']).toBe(1)
    // And no request: the tap found everything there.
    expect(requests.filter((r) => r.url === '/b')).toHaveLength(1)
  })

  test('a link that only came into view renders nothing ahead', async () => {
    await boot('/a')
    for (const k of Object.keys(renders)) delete renders[k]

    prefetch('/b')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })

    expect(isPrerendered(2, '/b')).toBe(false)
    expect(renders['/b']).toBeUndefined()
  })

  test('a guess about a page not gone to is dropped by the navigation that goes elsewhere', async () => {
    await boot('/a')
    prefetch('/b', undefined, true)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(isPrerendered(2, '/b')).toBe(true)

    await go('/deep')

    expect(isPrerendered(2, '/b')).toBe(false)
    expect(visiblePage()).toBe('/deep')
  })

  test('the page prerendered is a real page afterwards: it can be returned to with its state', async () => {
    await boot('/a')
    prefetch('/b', undefined, true)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })
    await go('/b')
    await type('/b', 'kept')
    await go('/a')
    await back('/b')

    expect(visiblePage()).toBe('/b')
    expect(field('/b')!.value).toBe('kept')
  })
})

describe('what a mutation forgets', () => {
  // An action that revalidated wrote something. The list a link prefetched
  // before it still showed the table without the new row - visit() landed
  // on it with no request, a reload showed the row - and the pages held for
  // the back button were from before it too.

  test('a prefetched page is fetched again, and a held page is asked for again', async () => {
    await boot('/a')
    await go('/b')
    prefetch('/deep')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(requests.map((r) => r.url)).toEqual(['/b', '/deep'])

    // What unwrapRevalidated does with an action's answer.
    forgetOtherPages()

    await go('/deep')
    expect(requests.map((r) => r.url)).toEqual(['/b', '/deep', '/deep'])

    await back('/a')
    // Held before the mutation; not revealed after it.
    expect(requests.map((r) => r.url)).toEqual(['/b', '/deep', '/deep', '/a'])
    expect(visiblePage()).toBe('/a')
  })

  test('the page on screen is not touched', async () => {
    await boot('/a')
    await go('/b')
    await type('/b', 'typed')

    forgetOtherPages()

    expect(visiblePage()).toBe('/b')
    expect(field('/b')!.value).toBe('typed')
  })
})

describe('what is never prefetched', () => {
  test('the page just left, which a link back would reveal', async () => {
    // On every page a link to the page before it; a prefetch of it was one
    // wasted payload per navigation.
    await boot('/a')
    await go('/b')

    prefetch('/a')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })

    expect(requests.map((r) => r.url)).toEqual(['/b'])
  })
})

describe('the whole document rendered again after an action', () => {
  // revalidate("all") on a page reached by a client navigation. The root's
  // entry and the outer boundaries' entries are keyed by the url the
  // document loaded with; showing the new tree under the current url made
  // a second entry at every level and remounted the app under it - the
  // "added to cart" message went with the form's state.

  test('reconciles in place: the form keeps what was typed, and nothing renders twice', async () => {
    await boot('/a')
    await go('/b')
    await act(async () => {
      ;(window as unknown as { __setPage: Record<string, (v: string) => void> }).__setPage['/b']!('kept')
    })
    for (const k of Object.keys(renders)) delete renders[k]

    // As unwrapRevalidated does: forget what came before the write, then apply.
    await act(async () => {
      forgetOtherPages()
      applyRevalidated('all', renderRoute('/b', 0))
    })
    await act(async () => {})

    expect(visiblePage()).toBe('/b')
    // React's own state, not the element's value: an instance that was
    // mounted again would start from ''.
    expect(document.querySelector('[data-page="/b"]')!.getAttribute('data-value')).toBe('kept')
    expect(field('/b')!.value).toBe('kept')
    // Re-rendered once, in place - not mounted again under another key.
    expect(renders['/b']).toBe(1)
    expect(document.querySelectorAll('[data-page="/b"]')).toHaveLength(1)
  })

  test('after a document load too', async () => {
    await boot('/a')
    await act(async () => {
      ;(window as unknown as { __setPage: Record<string, (v: string) => void> }).__setPage['/a']!('kept')
    })
    for (const k of Object.keys(renders)) delete renders[k]

    await act(async () => {
      applyRevalidated('all', renderRoute('/a', 0))
    })
    await act(async () => {})

    expect(visiblePage()).toBe('/a')
    expect(document.querySelector('[data-page="/a"]')!.getAttribute('data-value')).toBe('kept')
    expect(renders['/a']).toBe(1)
  })
})
