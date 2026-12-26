// Who may create, edit and delete, each on its own: readOnly was the only
// switch, and it took all three - a viewer who may look, a member who may edit
// but not delete, could not be said. Each permission is asked as the visitor,
// where a button is drawn and again where the action runs, because a page's
// buttons are not a guard.

import { describe, expect, test } from 'bun:test'
import { isValidElement } from 'react'
import type { ReactNode } from 'react'
import * as z from 'zod'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { sectionComponent } from '@rsc-kit/core/section'
import { bulkRecords, deleteRecord, saveRecord } from './acting'
import { definePanel } from '../src/admin/panel'
import type { Authorize, PanelAsk } from '../src/admin/registry'
import type { Tenant } from '../src/resource'
import type { AdminTheme } from '../src/admin/theme'
import { theme } from './theme'
import { defineResource } from '../src/resource'
import type { BulkAction, Permission } from '../src/resource'
import { memorySource } from '../src/memory'

type Thing = { id: number; name: string }

const form = z.object({ name: z.string() })
const everything = { dir: 'asc' as const, page: 1, perPage: null, filters: {}, searchable: [] }

function things(
  can: Partial<Record<'create' | 'update' | 'delete', Permission>>,
  bulkActions: BulkAction<Thing>[] = [],
) {
  const source = memorySource<Thing, z.infer<typeof form>>(
    [
      { id: 1, name: 'one' },
      { id: 2, name: 'two' },
    ],
    'id',
    (id, values) => ({ id, ...values }),
  )

  return {
    source,
    resource: defineResource<Thing>()({
      name: 'things',
      key: 'id',
      title: 'name',
      source,
      table: (col) => [col.text('name')],
      form,
      can,
      bulkActions,
    }),
  }
}

/** As a request does: flash, revalidate and the panel's reads all want one. */
const visit = <T,>(run: () => Promise<T>) => withRequest(new Request('http://panel.test/admin'), () => withCache(run))

// The saves that are let through flash a toast, which wants a response no
// test has; what they did is read from the source instead.
const settle = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    () => undefined,
  )

const names = async (source: ReturnType<typeof things>['source']) =>
  (await source.list(everything, { tenant: null })).rows.map((row) => row.name)

const post = (values: Record<string, string>) => {
  const data = new FormData()

  for (const [key, value] of Object.entries(values)) data.append(key, value)

  return data
}

/** What the panel handed its theme: each themed piece's props, the async parts awaited. */
async function drawnBy(
  node: ReactNode,
  drawn: Map<string, Record<string, unknown>>,
  themed: Map<unknown, string>,
): Promise<void> {
  if (Array.isArray(node)) {
    for (const child of node) await drawnBy(child, drawn, themed)
    return
  }

  if (!isValidElement(node)) return

  const props = node.props as Record<string, unknown>

  if (themed.has(node.type)) {
    drawn.set(themed.get(node.type)!, props)
  } else if (typeof node.type === 'function') {
    // A section's boundary is the engine's; what the panel drew is inside it.
    const component = (sectionComponent(node.type) ?? node.type) as (props: unknown) => ReactNode

    await drawnBy(await component(props), drawn, themed)
    return
  }

  for (const value of Object.values(props)) await drawnBy(value as ReactNode, drawn, themed)
}

async function page(
  path: string,
  resource: ReturnType<typeof things>['resource'],
  render: 'Index' | 'Create' | 'Edit',
  params: Record<string, string>,
  authorize?: Authorize,
) {
  const captured: AdminTheme = { ...theme }
  const themed = new Map<unknown, string>()

  for (const key of ['Page', 'IndexButtons', 'Table', 'Form'] as const) {
    const named = () => null
    captured[key] = named as never
    themed.set(named, key)
  }

  const panel = definePanel({ theme: captured, path, resources: [resource], ...(authorize ? { authorize } : {}) })
  const drawn = new Map<string, Record<string, unknown>>()
  const Page = panel[render] as (props: unknown) => ReactNode

  await visit(() =>
    drawnBy(
      Page({ params: Promise.resolve(params), searchParams: Promise.resolve({ dir: 'asc', page: 1 }) }),
      drawn,
      themed,
    ),
  )

  return { panel, drawn }
}

describe("a resource's can", () => {
  test('a delete it refuses is refused by the action, alone and in bulk, and nothing is deleted', async () => {
    const { source, resource } = things({ delete: false })

    definePanel({ theme, path: '/p-del', resources: [resource] })

    await expect(deleteRecord('/p-del', 'things', 'list', '1')).rejects.toThrow('not allowed to delete things')
    await expect(bulkRecords('/p-del', 'things', 'delete', ['1', '2'])).rejects.toThrow('not allowed to delete things')
    expect(await names(source)).toEqual(['one', 'two'])

    // Editing is still theirs.
    await settle(saveRecord('/p-del', 'things', '1', post({ name: 'uno' })))
    expect(await names(source)).toEqual(['uno', 'two'])
  })

  test('a function is asked as the visitor, on each call', async () => {
    let role = 'viewer'
    const { source, resource } = things({ create: () => role !== 'viewer', update: async () => role !== 'viewer' })

    definePanel({ theme, path: '/p-fn', resources: [resource] })

    await expect(saveRecord('/p-fn', 'things', null, post({ name: 'three' }))).rejects.toThrow(
      'not allowed to create things',
    )
    await expect(saveRecord('/p-fn', 'things', '1', post({ name: 'uno' }))).rejects.toThrow(
      'not allowed to edit things',
    )
    expect(await names(source)).toEqual(['one', 'two'])

    role = 'member'
    await settle(saveRecord('/p-fn', 'things', null, post({ name: 'three' })))
    expect(await names(source)).toEqual(['one', 'two', 'three'])
  })

  test('a bulk action whose can says no is refused and never runs', async () => {
    const ran: Thing[][] = []
    const { resource } = things({}, [
      { name: 'archive', label: 'Archive', can: false, run: (rows) => void ran.push(rows) },
    ])

    definePanel({ theme, path: '/p-bulk', resources: [resource] })

    await expect(bulkRecords('/p-bulk', 'things', 'archive', ['1'])).rejects.toThrow('not allowed to Archive')
    expect(ran).toEqual([])
  })

  test('what a visitor may not do is not drawn', async () => {
    const { resource } = things({ create: false, update: false, delete: false }, [
      { name: 'archive', label: 'Archive', run: () => {} },
      { name: 'purge', label: 'Purge', can: () => false, run: () => {} },
    ])
    const { drawn } = await page('/p-ui', resource, 'Index', { resource: 'things' })
    const table = drawn.get('Table')!

    expect(drawn.get('IndexButtons')?.create).toBeUndefined()
    expect((table.rows as { id: string; edit?: string }[]).map((row) => [row.id, 'edit' in row])).toEqual([
      ['1', false],
      ['2', false],
    ])
    expect(table.remove).toBeUndefined()
    expect((table.bulk as { actions: { name: string }[] }).actions.map((action) => action.name)).toEqual(['archive'])
  })

  test('and what they may is, as before', async () => {
    const { resource } = things({})
    const { drawn } = await page('/p-ui-all', resource, 'Index', { resource: 'things' })
    const table = drawn.get('Table')!

    expect(drawn.get('IndexButtons')?.create).toEqual({ href: '/p-ui-all/things/new', label: 'New thing' })
    expect((table.rows as { edit?: string }[]).map((row) => row.edit)).toEqual([
      '/p-ui-all/things/1',
      '/p-ui-all/things/2',
    ])
    expect(table.remove).toBeDefined()
    expect((table.bulk as { actions: { name: string }[] }).actions.map((action) => action.name)).toEqual(['delete'])
  })

  test('an edit page it may not edit is a 404, before anything is sent, and so is a new page it may not create on', async () => {
    const { resource } = things({ create: false, update: false })
    const { panel } = await page('/p-404', resource, 'Index', { resource: 'things' })
    const refused = (run: () => unknown) =>
      Promise.resolve()
        .then(run)
        .then(
          () => false,
          (error) => isNotFoundSignal(error),
        )

    expect(await refused(() => visit(() => panel.middleware({ resource: 'things' })))).toBe(false)
    expect(await refused(() => visit(() => panel.middleware({ resource: 'things', id: '1' })))).toBe(true)

    // A new page has the list's params, and is told apart by its url: its
    // heading is in the stored shell, so it is refused before that is sent.
    const at = (url: string) =>
      refused(() =>
        withRequest(new Request(`http://panel.test${url}`), () =>
          withCache(() => panel.middleware({ resource: 'things' })),
        ),
      )

    expect(await at('/p-404/things/new')).toBe(true)
    expect(await at('/p-404/things')).toBe(false)

    const { drawn } = await page('/p-404-new', things({ create: false }).resource, 'Index', { resource: 'things' })

    expect(drawn.get('IndexButtons')?.create).toBeUndefined()
  })

  test('is said once: read-only, or what may be done, not both, and only of create, update and delete', () => {
    const define = (extra: Record<string, unknown>) => () =>
      defineResource<Thing>()({
        name: 'odd',
        key: 'id',
        title: 'name',
        source: memorySource<Thing, z.infer<typeof form>>([], 'id', (id, values) => ({ id, ...values })),
        table: () => [],
        form,
        ...extra,
      })

    expect(define({ readOnly: true, can: { delete: false } })).toThrow(
      'read-only, so nobody may create, edit or delete it',
    )
    expect(define({ can: { publish: false } })).toThrow('can.publish is not one of create, update, delete')
    expect(define({ can: { delete: 'owner' } })).toThrow('can.delete is true, false or a function')
    expect(define({ bulkActions: [{ name: 'a', label: 'A', can: 'yes', run: () => {} }] })).toThrow(
      "the bulk action a's can is true, false or a function",
    )
  })
})

describe("the panel's authorize, asked about one resource", () => {
  // One policy for the whole panel - a role table - instead
  // of a can on every resource. It is asked first; a resource's can after.
  const policy =
    (refuse: (ask: PanelAsk) => boolean, asked: PanelAsk[] = []): Authorize =>
    (_, ask) =>
      ask ? (asked.push(ask), !refuse(ask)) : true

  test('is asked about each operation, and its no is a no however the resource says yes', async () => {
    const asked: PanelAsk[] = []
    const { source, resource } = things({}, [{ name: 'archive', label: 'Archive', run: () => {} }])

    definePanel({
      theme,
      path: '/pa-ops',
      resources: [resource],
      authorize: policy((ask) => ask.operation === 'delete' || ask.operation === 'action', asked),
    })

    await expect(visit(() => deleteRecord('/pa-ops', 'things', 'list', '1'))).rejects.toThrow(
      'not allowed to delete things',
    )
    await expect(visit(() => bulkRecords('/pa-ops', 'things', 'delete', ['1']))).rejects.toThrow(
      'not allowed to delete things',
    )
    await expect(visit(() => bulkRecords('/pa-ops', 'things', 'archive', ['1']))).rejects.toThrow(
      'not allowed to Archive',
    )
    expect(await names(source)).toEqual(['one', 'two'])

    await settle(visit(() => saveRecord('/pa-ops', 'things', '1', post({ name: 'uno' }))))
    expect(await names(source)).toEqual(['uno', 'two'])
    expect(asked).toContainEqual({ resource: 'things', operation: 'delete', tenant: null })
    expect(asked).toContainEqual({ resource: 'things', operation: 'action', action: 'archive', tenant: null })
    expect(asked).toContainEqual({ resource: 'things', operation: 'update', tenant: null })
  })

  test('is told the tenant the panel is in, for a role each tenant gives', async () => {
    const [acme, globex] = [
      { id: 'acme', name: 'Acme' },
      { id: 'globex', name: 'Globex' },
    ]
    let current: Tenant = acme!
    const { source, resource } = things({})
    const panel = definePanel({
      theme,
      path: '/pa-tenant',
      resources: [resource],
      tenancy: { tenants: () => [acme!, globex!], current: () => current, switch: () => {} },
      authorize: policy((ask) => ask.tenant?.id !== 'acme' && ask.operation !== 'view'),
    })
    const edit = () => visit(() => panel.middleware({ resource: 'things', id: '1' }))
    const remove = () => visit(() => deleteRecord('/pa-tenant', 'things', 'list', '1'))

    await edit()
    current = globex!
    await expect(Promise.resolve().then(edit)).rejects.toThrow()
    await expect(remove()).rejects.toThrow('not allowed to delete things')
    expect(await names(source)).toEqual(['one', 'two'])
  })

  test('what it refuses is not drawn', async () => {
    const { resource } = things({}, [{ name: 'archive', label: 'Archive', run: () => {} }])
    const { drawn } = await page(
      '/pa-ui',
      resource,
      'Index',
      { resource: 'things' },
      policy((ask) => ask.operation !== 'view' && ask.operation !== 'action'),
    )
    const table = drawn.get('Table')!

    expect(drawn.get('IndexButtons')?.create).toBeUndefined()
    expect((table.rows as { edit?: string }[]).map((row) => row.edit)).toEqual([undefined, undefined])
    expect(table.remove).toBeUndefined()
    expect((table.bulk as { actions: { name: string }[] }).actions.map((action) => action.name)).toEqual(['archive'])
  })

  test('a resource it may not view is gone: no link, a 404, and no action on it', async () => {
    const { source, resource } = things({})
    const shown = defineResource<Thing>()({
      name: 'others',
      key: 'id',
      title: 'name',
      source: memorySource<Thing, z.infer<typeof form>>([], 'id', (id, values) => ({ id, ...values })),
      table: (col) => [col.text('name')],
      form,
    })
    const panel = definePanel({
      theme,
      path: '/pa-view',
      resources: [resource, shown],
      authorize: policy((ask) => ask.resource === 'things' && ask.operation === 'view'),
    })
    const refused = (run: () => unknown) =>
      Promise.resolve()
        .then(run)
        .then(
          () => false,
          (error) => isNotFoundSignal(error),
        )

    expect(await refused(() => visit(() => panel.middleware({ resource: 'things' })))).toBe(true)
    expect(await refused(() => visit(() => panel.middleware({ resource: 'others' })))).toBe(false)
    await expect(visit(() => deleteRecord('/pa-view', 'things', 'list', '1'))).rejects.toThrow(
      'not allowed to use things',
    )
    expect(await names(source)).toEqual(['one', 'two'])
  })

  test('an authorize that takes no second argument lets in what it let in before', async () => {
    const { resource } = things({})
    const { drawn } = await page('/pa-plain', resource, 'Index', { resource: 'things' }, () => true)

    expect(drawn.get('IndexButtons')?.create).toEqual({ href: '/pa-plain/things/new', label: 'New thing' })
    expect((drawn.get('Table')!.bulk as { actions: { name: string }[] }).actions.map((action) => action.name)).toEqual([
      'delete',
    ])
  })
})
