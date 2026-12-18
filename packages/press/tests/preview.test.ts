import { describe, expect, test } from 'bun:test'
import * as z from 'zod'
import { isRedirectSignal } from '@rsc-kit/core/redirect'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { withRevalidation } from '@rsc-kit/core/revalidate'
import { previewRecord } from './acting'
import { definePanel } from '../src/admin/panel'
import { defineResource } from '../src/resource'
import { memorySource } from '../src/memory'
import { theme } from './theme'

type Post = { id: number; title: string; slug: string | null }
const form = z.object({ title: z.string() })

const posts = (preview?: (row: Post) => string | null) =>
  defineResource<Post>()({
    name: 'posts',
    key: 'id',
    title: 'title',
    source: memorySource<Post, z.infer<typeof form>>(
      [
        { id: 1, title: 'Hello', slug: 'hello' },
        { id: 2, title: 'No page', slug: null },
      ],
      'id',
      (id, values) => ({ id, slug: null, ...values }),
    ),
    table: (col) => [col.text('title')],
    form,
    ...(preview ? { preview } : {}),
  })

/** Run the action as the panel would, and say where it went and what it set. */
async function run(path: string, id: string) {
  return await withRequest(new Request('https://site.test/_rsc/action', { method: 'POST' }), () =>
    withRevalidation(() =>
      withResponseDraft(async ({ taken }) => {
        const outcome = await previewRecord(path, 'posts', id).then(
          () => null,
          (error: unknown) =>
            isRedirectSignal(error) ? { to: (error as { location: string }).location } : { failed: String(error) },
        )

        return {
          outcome,
          cookies: taken()
            .getSetCookie()
            .map((cookie) => cookie.split('=')[0]),
        }
      }),
    ),
  )
}

describe('previewing a record', () => {
  test('turns on draft mode for the editor and goes to the record on the site', async () => {
    definePanel({ theme, path: '/p1', resources: [posts((row) => (row.slug ? `/blog/${row.slug}` : null))] })

    expect(await run('/p1', '1')).toEqual({ outcome: { to: '/blog/hello' }, cookies: ['rsc-draft', 'rsc-draft-hint'] })
  })

  test('is refused for a record with no page, and for a resource that names none, without turning anything on', async () => {
    definePanel({ theme, path: '/p2', resources: [posts((row) => (row.slug ? `/blog/${row.slug}` : null))] })
    definePanel({ theme, path: '/p3', resources: [posts()] })

    for (const [path, id] of [
      ['/p2', '2'],
      ['/p3', '1'],
    ] as const) {
      const { outcome, cookies } = await run(path, id)

      expect(outcome).toMatchObject({ failed: expect.stringContaining('no page to preview') })
      expect(cookies).toEqual([])
    }
  })

  test('asks the panel first, as a save does', async () => {
    definePanel({ theme, path: '/p4', resources: [posts((row) => `/blog/${row.slug}`)], authorize: () => false })

    const { outcome, cookies } = await run('/p4', '1')

    expect(outcome).not.toHaveProperty('to')
    expect(cookies).toEqual([])
  })
})
