// A panel whose tenant is in its url: /acme/admin and /globex/admin, one
// panel defined at '/[team]/admin'. The url names a team, and that is a
// claim: a team the visitor is not in is a 404, on a page and in an action,
// whichever team the action was bound under.

import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { isRedirectSignal } from '@rsc-kit/core/redirect'
import { withRequest } from '@rsc-kit/core/request'
import { deleteRecord, switchTenant } from './acting'
import { definePanel } from '../src/admin/panel'
import type { TableProps } from '../src/admin/theme'
import { theme } from './theme'
import { defineResource } from '../src/resource'
import type { Tenant } from '../src/resource'
import { memorySource } from '../src/memory'
import { perTenant } from '../src/tenant'

type Post = { id: number; title: string }

const acme: Tenant = { id: 'acme', name: 'Acme' }
const globex: Tenant = { id: 'globex', name: 'Globex' }
const form = z.object({ title: z.string() })

/** Acme has posts 1 and 2; Globex has 3. */
function posts() {
  const sources = new Map<string, ReturnType<typeof memorySource<Post, z.infer<typeof form>>>>()
  const source = perTenant((tenant) => {
    let found = sources.get(String(tenant))

    if (!found) {
      found = memorySource<Post, z.infer<typeof form>>(
        tenant === 'acme'
          ? [
              { id: 1, title: 'One' },
              { id: 2, title: 'Two' },
            ]
          : [{ id: 3, title: 'Three' }],
        'id',
        (id, values) => ({ id, ...values }),
      )
      sources.set(String(tenant), found)
    }

    return found
  })

  return {
    resource: defineResource<Post>()({
      name: 'posts',
      key: 'id',
      title: 'title',
      source,
      table: (col) => [col.text('title')],
      form,
    }),
    titles: async (tenant: Tenant) =>
      (await source.list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, { tenant })).rows.map(
        (row) => row.title,
      ),
  }
}

const visit = <T,>(url: string, run: () => Promise<T>) =>
  withRequest(new Request(`http://panel.test${url}`), () => withCache(run))

/** The table's props, as a page at that team's url hands them to the theme. */
async function tableAt(panel: ReturnType<typeof definePanel>, team: string): Promise<TableProps> {
  const params = Promise.resolve({ team, resource: 'posts' })
  const element = (panel.Table as (props: unknown) => ReactElement<{ children: ReactElement }>)({
    params,
    searchParams: Promise.resolve({ dir: 'asc', page: 1 }),
  })
  let found: ReactElement = element

  // Into the section's boundary, to the component the panel drew.
  while (typeof found.type !== 'function' || (found.type as { name?: string }).name !== 'TableBody') {
    const inner =
      (found.props as { children?: ReactElement }).children ??
      (found.type as (props: unknown) => ReactElement)(found.props)
    found = inner
  }

  return (
    await visit(`/${team}/admin/posts`, () =>
      (found.type as (props: unknown) => Promise<ReactElement<TableProps>>)(found.props),
    )
  ).props
}

const notFoundIn = (run: () => Promise<unknown>) =>
  run().then(
    () => false,
    (error) => isNotFoundSignal(error),
  )

const panelAt = (path: string, authorize?: (params: Record<string, string>) => boolean) => {
  const { resource, titles } = posts()

  return {
    panel: definePanel({
      theme,
      path,
      resources: [resource],
      ...(authorize ? { authorize } : {}),
      tenancy: { tenants: () => [acme, globex], param: 'team' },
    }),
    titles,
  }
}

describe('a panel whose tenant is in its url', () => {
  test("shows the team the url names, links under it, and is a 404 for a team that is not the visitor's", async () => {
    const { panel } = panelAt('/[team]/u1')

    const atAcme = await tableAt(panel, 'acme')

    expect(atAcme.rows.map((row) => [row.id, row.edit])).toEqual([
      ['1', '/acme/u1/posts/1'],
      ['2', '/acme/u1/posts/2'],
    ])
    expect((await tableAt(panel, 'globex')).rows.map((row) => row.id)).toEqual(['3'])

    expect(await notFoundIn(() => tableAt(panel, 'initech'))).toBe(true)
    expect(await notFoundIn(() => visit('/initech/u1', () => panel.middleware({ team: 'initech' })))).toBe(true)
    expect(await notFoundIn(() => visit('/acme/u1', () => panel.middleware({ team: 'acme' })))).toBe(false)
  })

  test("an action works in the team it was bound under, and never in one that is not the visitor's", async () => {
    const { titles } = panelAt('/[team]/u2')

    // 3 is Globex's: from Acme's url it is not there to delete.
    await deleteRecord('/acme/u2', 'posts', 'list', '3').catch(() => {})
    expect(await titles(globex)).toEqual(['Three'])

    await deleteRecord('/globex/u2', 'posts', 'list', '3').catch(() => {})
    expect(await titles(globex)).toEqual([])

    await expect(deleteRecord('/initech/u2', 'posts', 'list', '1')).rejects.toThrow(
      "no tenant chosen, or not one of this visitor's",
    )
    expect(await titles(acme)).toEqual(['One', 'Two'])
  })

  test("authorize is handed the url's segments", async () => {
    const seen: Record<string, string>[] = []
    const { panel } = panelAt('/[team]/u3', (params) => (seen.push(params), params.team !== 'globex'))

    expect(await notFoundIn(() => visit('/acme/u3', () => panel.middleware({ team: 'acme' })))).toBe(false)
    expect(await notFoundIn(() => visit('/globex/u3', () => panel.middleware({ team: 'globex' })))).toBe(true)
    await expect(deleteRecord('/globex/u3', 'posts', 'list', '3')).rejects.toThrow('not allowed')
    expect(seen).toContainEqual({ team: 'acme' })
    expect(seen).toContainEqual({ team: 'globex' })
  })

  test("switching goes to the other team's url, and only to one of the visitor's", async () => {
    panelAt('/[team]/u4')

    const went = await visit('/acme/u4', () =>
      switchTenant('/acme/u4', 'globex').then(
        () => null,
        (error: unknown) => (isRedirectSignal(error) ? (error as { location: string }).location : String(error)),
      ),
    )

    expect(went).toBe('/globex/u4')
    await expect(switchTenant('/acme/u4', 'initech')).rejects.toThrow("not one of this visitor's tenants")
  })

  test('is said once, and only of a segment the path has', () => {
    const define = (path: string, tenancy: object) => () =>
      definePanel({ theme, path, resources: [], tenancy: tenancy as never })

    expect(define('/[team]/v1', { tenants: () => [], param: 'org' })).toThrow(
      'tenancy.param is "org", which is not a segment',
    )
    expect(define('/[team]/v2', { tenants: () => [], param: 'team', current: () => acme })).toThrow('the url is both')
    expect(define('/v3', { tenants: () => [] })).toThrow('takes param')
    expect(() => definePanel({ theme, path: '/[resource]/v4', resources: [] })).toThrow(
      "[resource] and [id] are the panel's own",
    )
    expect(() => definePanel({ theme, path: '/[Team]/v5', resources: [] })).toThrow("a panel's path")
    expect(definePanel({ theme, path: '/[team]/v6', resources: [] }).path).toBe('/[team]/v6')
  })
})
