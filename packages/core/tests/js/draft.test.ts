// Draft mode: one editor sees the page as it is now, everyone else the page
// as it was stored. What is pinned here is the switch - a cookie a visitor
// cannot write - and the host skipping every stored and kept copy for the
// request that carries it, and only for that one.

import { afterEach, describe, expect, test } from 'bun:test'
import { draftMode, requestInDraft, validDraftCookie } from '../../src/draft'
import { configureChanged, sign, signFor } from '../../src/changed'
import { drafting, markDraft, withRequest, withResponseDraft, withoutRequest } from '../../src/request'
import { cache } from '../../src/cache'
import { createRscHandler } from '../../src/host'
import { httpHostCalls } from '../../src/hostCalls'
import { withRevalidation } from '../../src/revalidate'
import type { RouteManifest } from '../../src/manifest'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('draft.test.ts')

configureChanged({ secret: 'draft-test-secret' })

afterEach(() => {
  delete process.env.RSC_SIGNING_SECRET_PREVIOUS
  configureChanged({ secret: 'draft-test-secret' })
})

const inAction = <T>(request: Request, run: (taken: () => Headers) => Promise<T>) =>
  withRequest(request, () => withRevalidation(() => withResponseDraft(({ taken }) => run(taken))))

/** The Set-Cookie headers an action that turns draft mode on answers with. */
async function enabled(url = 'https://app.test/_rsc/action', options?: { maxAge?: number }): Promise<string[]> {
  return await inAction(new Request(url, { method: 'POST' }), async (taken) => {
    await (await draftMode()).enable(options)

    return taken().getSetCookie()
  })
}

/** The draft cookie's value, as the browser would send it back. */
async function draftCookie(): Promise<string> {
  const set = (await enabled()).find((c) => c.startsWith('rsc-draft='))!

  return set.slice('rsc-draft='.length).split(';')[0]!
}

describe('the cookie', () => {
  test('is HttpOnly, Lax and for the whole site, with a hint beside it a service worker can read', async () => {
    const [signed, hint] = await enabled('https://app.test/_rsc/action')

    expect(signed).toMatch(/^rsc-draft=\d+\.[\w-]{22}; /)
    expect(signed).toContain('Path=/')
    expect(signed).toContain('HttpOnly')
    expect(signed).toContain('SameSite=Lax')
    expect(signed).toContain('Max-Age=3600')
    expect(signed).toContain('Secure')
    expect(hint).toStartWith('rsc-draft-hint=1;')
    expect(hint).not.toContain('HttpOnly')
  })

  test('is not Secure on plain http, where the browser would drop it', async () => {
    const [signed] = await enabled('http://localhost:5173/_rsc/action')

    expect(signed).not.toContain('Secure')
  })

  test('is checked: one enable() wrote is valid, anything else is not', async () => {
    const value = await draftCookie()
    const [expires, signature] = value.split('.') as [string, string]

    expect(await validDraftCookie(value)).toBe(true)
    // Made up, tampered with, or kept longer than it was signed for.
    expect(await validDraftCookie('1')).toBe(false)
    expect(await validDraftCookie(`${expires}.AAAAAAAAAAAAAAAAAAAAAA`)).toBe(false)
    expect(await validDraftCookie(`${Number(expires) + 86_400}.${signature}`)).toBe(false)
    expect(await validDraftCookie(value, (Number(expires) + 1) * 1000)).toBe(false)
  })

  test('is refused once its own Max-Age has passed, whatever the browser kept', async () => {
    const set = (await enabled(undefined, { maxAge: 60 }))[0]!
    const value = set.slice('rsc-draft='.length).split(';')[0]!

    expect(set).toContain('Max-Age=60')
    expect(await validDraftCookie(value)).toBe(true)
    expect(await validDraftCookie(value, Date.now() + 61_000)).toBe(false)
  })

  // Names are the app's to choose, from a url as often as not, and a page
  // hands their signatures to every visitor. None of them is a draft cookie.
  test('cannot be had by asking a page to sign a name', async () => {
    const expires = Math.floor(Date.now() / 1000) + 3600

    for (const name of [String(expires), `rsc-kit:draft-mode ${expires}`, `draft-mode ${expires}`]) {
      expect(await validDraftCookie(`${expires}.${await sign(name)}`)).toBe(false)
    }

    expect(await validDraftCookie(`${expires}.${await signFor('draft-mode', String(expires))}`)).toBe(true)
  })

  test('another secret does not open it, and the one a rotation is leaving still does', async () => {
    const value = await draftCookie()

    configureChanged({ secret: 'someone-elses' })
    expect(await validDraftCookie(value)).toBe(false)

    process.env.RSC_SIGNING_SECRET_PREVIOUS = 'draft-test-secret'
    configureChanged({ secret: 'the-new-one' })
    expect(await validDraftCookie(value)).toBe(true)
  })

  test('a request is in draft mode only with a valid one, among any other cookies', async () => {
    const value = await draftCookie()
    const at = (cookie?: string) => new Request('https://app.test/', cookie ? { headers: { cookie } } : {})

    expect(await requestInDraft(at())).toBe(false)
    expect(await requestInDraft(at('session=abc'))).toBe(false)
    expect(await requestInDraft(at(`rsc-draft=${value.split('.')[0]}.forged`))).toBe(false)
    expect(await requestInDraft(at('rsc-draft-hint=1'))).toBe(false)
    expect(await requestInDraft(at(`session=abc; rsc-draft=${value}; theme=dark`))).toBe(true)
  })

  test('enable() needs a response it can still set a cookie on', async () => {
    await expect(
      withRequest(new Request('https://app.test/'), async () => (await draftMode()).enable()),
    ).rejects.toThrow(/response/)
  })
})

describe('isEnabled', () => {
  test('is the request the host marked, and false outside one', async () => {
    expect((await draftMode()).isEnabled).toBe(false)

    const [marked, unmarked, asNobody] = await withRequest(new Request('https://app.test/'), async () => {
      const before = (await draftMode()).isEnabled

      markDraft()

      return [(await draftMode()).isEnabled, before, await withoutRequest(async () => (await draftMode()).isEnabled)]
    })

    expect(marked).toBe(true)
    expect(unmarked).toBe(false)
    // Work kept for everyone is the published page.
    expect(asNobody).toBe(false)
  })

  test('follows enable() and disable() within the request that calls them, and asks for everything again', async () => {
    const seen = await inAction(new Request('https://app.test/_rsc/action', { method: 'POST' }), async () => {
      const draft = await draftMode()
      const states: boolean[] = [draft.isEnabled]

      await draft.enable()
      states.push(draft.isEnabled, drafting())
      await draft.disable()
      states.push(draft.isEnabled)

      return states
    })

    expect(seen).toEqual([false, true, true, false])
  })

  test('disable() clears both cookies', async () => {
    const cleared = await inAction(new Request('https://app.test/_rsc/action', { method: 'POST' }), async (taken) => {
      await (await draftMode()).disable()

      return taken().getSetCookie()
    })

    expect(cleared.map((c) => c.split('=')[0])).toEqual(['rsc-draft', 'rsc-draft-hint'])
    expect(cleared.every((c) => c.includes('Max-Age=0'))).toBe(true)
  })
})

describe('cache() across requests', () => {
  test('is worked out fresh in draft mode, inside the request, and keeps nothing', async () => {
    let runs = 0
    const post = cache(
      async (slug: string) => {
        runs++

        return { slug, draft: (await draftMode()).isEnabled }
      },
      { key: 'draft-test.post', revalidate: 60 },
    )

    const published = await withRequest(new Request('https://app.test/'), () => post('hello'))
    const draft = await withRequest(new Request('https://app.test/'), () => (markDraft(), post('hello')))
    const again = await withRequest(new Request('https://app.test/'), () => post('hello'))

    expect(published).toEqual({ slug: 'hello', draft: false })
    expect(draft).toEqual({ slug: 'hello', draft: true })
    // The published copy, still - the draft was never written over it.
    expect(again).toEqual({ slug: 'hello', draft: false })
    expect(runs).toBe(2)
  })
})

describe('the host call', () => {
  test('tells the backend a request is in draft mode, and says nothing otherwise', async () => {
    const seen: Record<string, string>[] = []
    const call = httpHostCalls({
      endpoint: 'http://127.0.0.1:9999/__rsc/host-call',
      secret: 's3cret',
      fetch: (async (_url: unknown, init: any) => {
        seen.push(Object.fromEntries(Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), String(v)])))

        return new Response(JSON.stringify({ result: 'ok' }), { headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch,
    })

    await withRequest(new Request('https://app.test/blog/hello'), () => (markDraft(), call('Posts.find', 'hello')))
    await withRequest(new Request('https://app.test/blog/hello', { headers: { 'x-rsc-draft': '1' } }), () =>
      call('Posts.find', 'hello'),
    )

    expect(seen[0]!['x-rsc-draft']).toBe('1')
    // The header is the engine's to send, never the visitor's to forward.
    expect(seen[1]!['x-rsc-draft']).toBeUndefined()
  })
})

describe('the host', () => {
  const manifest: RouteManifest = {
    version: 1,
    build: { output: 'server', exportPath: 'dist', payloadName: '' },
    routes: [
      {
        component: 'app/docs/page',
        segments: [{ type: 'static', value: 'docs' }],
        layouts: ['app/layout'],
        loadings: [],
        middleware: [],
        slots: {},
        sections: [],
        staticParams: false,
      },
    ],
    intercepts: [],
  }

  /** A stored page, and an engine that renders it fresh when asked to. */
  function stored() {
    const rendered: string[] = []
    const store = new Map([
      ['docs.html', '<html><body>from the build</body></html>'],
      ['docs.meta.json', JSON.stringify({ layouts: ['app/layout'] })],
      ['docs.seg1.flight', 'stored payload'],
    ])
    const html = (text: string) =>
      new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode(text)), c.close()) })
    const engine = {
      async handleRscStream(component: string) {
        rendered.push('rsc ' + component)

        return { stream: html('fresh payload'), segmentDepth: 1 }
      },
      async handleRscHtmlStream(component: string) {
        rendered.push('html ' + component)

        return { htmlStream: html('<html><body>rendered now</body></html>') }
      },
    }

    return {
      rendered,
      handle: createRscHandler({ engine: engine as never, manifest, prerendered: (name) => store.get(name) ?? null }),
    }
  }

  test('serves the stored page to everyone else, and renders it now for a visitor in draft mode', async () => {
    const { rendered, handle } = stored()
    const cookie = `rsc-draft=${await draftCookie()}`

    const published = (await handle(new Request('http://x/docs')))!

    expect(await published.text()).toContain('from the build')
    expect(rendered).toEqual([])

    const draft = (await handle(new Request('http://x/docs', { headers: { cookie } })))!

    expect(await draft.text()).toContain('rendered now')
    expect(draft.headers.get('cache-control')).toBe('private, no-store')
    expect(rendered).toEqual(['html app/docs/page'])

    // Its navigation too: the stored payload is the published one.
    const payload = (await handle(
      new Request('http://x/docs', { headers: { cookie, 'X-RSC': '1', 'X-RSC-Segments': 'app/layout' } }),
    ))!

    expect(await payload.text()).toBe('fresh payload')
    expect(payload.headers.get('cache-control')).toBe('private, no-store')
  })

  test('a forged or expired cookie is served the stored page, like anyone', async () => {
    const { rendered, handle } = stored()
    const [expires] = (await draftCookie()).split('.')

    for (const value of [`${expires}.AAAAAAAAAAAAAAAAAAAAAA`, `1.${(await draftCookie()).split('.')[1]}`]) {
      const response = (await handle(new Request('http://x/docs', { headers: { cookie: `rsc-draft=${value}` } })))!

      expect(await response.text()).toContain('from the build')
    }

    expect(rendered).toEqual([])
  })
})
