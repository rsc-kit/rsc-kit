// GET /_rsc/health: whether this renderer can serve. A platform routes to it
// on this answer, and a probe asks often, so it is never stored.

import { describe, expect, test } from 'bun:test'
import { createRscHandler } from '../../src/host'
import type { RouteManifest } from '../../src/manifest'

const manifest = { version: 1, routes: [], intercepts: [], apis: [] } as unknown as RouteManifest

const handle = createRscHandler({ engine: { manifest: () => manifest } as never, manifest, version: 'build-7' })

describe('/_rsc/health', () => {
  test('answers 200, uncached', async () => {
    const res = await handle(new Request('https://app.test/_rsc/health'))

    expect(res!.status).toBe(200)
    expect(await res!.json()).toEqual({ ok: true })
    expect(res!.headers.get('cache-control')).toBe('no-store')
  })

  test('answers HEAD with no body, and refuses anything else', async () => {
    const head = await handle(new Request('https://app.test/_rsc/health', { method: 'HEAD' }))

    expect(head!.status).toBe(200)
    expect(await head!.text()).toBe('')

    const post = await handle(new Request('https://app.test/_rsc/health', { method: 'POST' }))

    expect(post!.status).toBe(405)
  })
})
