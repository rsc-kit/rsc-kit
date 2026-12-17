// A row's own actions (Pause, Redeploy), a resource's (Sync now), and its list
// as CSV. Each is offered only to whom it may be, and asked again when it
// runs: what a menu offered is not a guard.

import { describe, expect, test } from 'bun:test'
import { isValidElement } from 'react'
import type { ReactNode } from 'react'
import * as z from 'zod'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { sectionComponent } from '@rsc-kit/core/section'
import { resourceAction, rowAction } from './acting'
import { definePanel } from '../src/admin/panel'
import type { AdminTheme, IndexProps, TableProps } from '../src/admin/theme'
import { theme } from './theme'
import { defineResource } from '../src/resource'
import type { ResourceDefinition } from '../src/resource'
import { memorySource } from '../src/memory'

type Site = { id: number; name: string; state: 'running' | 'paused' }

const form = z.object({ name: z.string(), state: z.enum(['running', 'paused']) })

function sites(extra: Partial<ResourceDefinition<Site, typeof form>> = {}, rows: Site[] = []) {
  const source = memorySource<Site, z.infer<typeof form>>(
    rows.length > 0
      ? rows
      : [
          { id: 1, name: 'Blog', state: 'running' },
          { id: 2, name: 'Shop', state: 'paused' },
        ],
    'id',
    (id, values) => ({ id, ...values }),
  )
  const resource = defineResource<Site>()({
    name: 'sites',
    key: 'id',
    title: 'name',
    source,
    table: (col) => [col.text('name').searchable(), col.text('state')],
    form,
    filters: ['state'],
    ...extra,
  } as ResourceDefinition<Site, typeof form>)

  return { source, resource }
}

const visit = <T,>(run: () => Promise<T>, url = 'http://panel.test/admin') => withRequest(new Request(url), () => withCache(run))

// A run that is let through flashes a toast, which wants a response no test has.
const settle = (promise: Promise<unknown>) => promise.then(() => undefined, () => undefined)

const states = async (source: ReturnType<typeof sites>['source']) =>
  (await source.list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, { tenant: null })).rows.map((row) => `${row.name}:${row.state}`)

async function drawnBy(node: ReactNode, drawn: Map<string, Record<string, unknown>>, themed: Map<unknown, string>): Promise<void> {
  if (Array.isArray(node)) {
    for (const child of node) await drawnBy(child, drawn, themed)
    return
  }

  if (!isValidElement(node)) return

  const props = node.props as Record<string, unknown>

  if (themed.has(node.type)) {
    drawn.set(themed.get(node.type)!, props)
  } else if (typeof node.type === 'function') {
    const component = (sectionComponent(node.type) ?? node.type) as (props: unknown) => ReactNode

    await drawnBy(await component(props), drawn, themed)
    return
  }

  for (const value of Object.values(props)) await drawnBy(value as ReactNode, drawn, themed)
}

/** The list page's Index and Table props, as the theme is handed them. */
async function listed(path: string, resource: ReturnType<typeof sites>['resource'], search: Record<string, unknown> = {}) {
  const captured: AdminTheme = { ...theme }
  const themed = new Map<unknown, string>()

  for (const key of ['Index', 'Table'] as const) {
    const named = (props: { table?: ReactNode }) => props.table ?? null
    captured[key] = named as never
    themed.set(named, key)
  }

  const panel = definePanel({ theme: captured, path, resources: [resource] })
  const drawn = new Map<string, Record<string, unknown>>()
  const Index = panel.Index as (props: unknown) => ReactNode

  await visit(() => drawnBy(Index({ params: Promise.resolve({ resource: 'sites' }), searchParams: Promise.resolve({ dir: 'asc', page: 1, ...search }) }), drawn, themed))

  // The Index's own table prop is drawn too: Index is themed, so its children are walked from its props.
  return { panel, index: drawn.get('Index') as unknown as IndexProps, table: drawn.get('Table') as unknown as TableProps }
}

const pause = {
  name: 'pause',
  label: 'Pause',
  done: 'paused',
  when: (row: Site) => row.state === 'running',
  run: (row: Site) => void (row.state = 'paused'),
}

describe('row actions', () => {
  test('are offered on the rows their when fits, and run on the row asked for', async () => {
    const { source, resource } = sites({ rowActions: [pause] })
    const { table } = await listed('/ra1', resource)

    expect(table.rowActions?.actions).toEqual([{ name: 'pause', label: 'Pause', destructive: false }])
    expect(table.rows.map((row) => [row.id, row.actions])).toEqual([
      ['1', ['pause']],
      ['2', []],
    ])

    await settle(visit(() => rowAction('/ra1', 'sites', 'pause', '1')))
    expect(await states(source)).toEqual(['Blog:paused', 'Shop:paused'])
  })

  test('are refused where when says no, where can says no, and for a row that is not there', async () => {
    let ran = 0
    const { resource } = sites({
      rowActions: [
        { ...pause, run: () => void ran++ },
        { name: 'purge', label: 'Purge', can: false, run: () => void ran++ },
      ],
    })
    const { table } = await listed('/ra2', resource)

    expect(table.rowActions?.actions.map((action) => action.name)).toEqual(['pause'])
    await expect(visit(() => rowAction('/ra2', 'sites', 'pause', '2'))).rejects.toThrow('Pause is not offered for this site')
    await expect(visit(() => rowAction('/ra2', 'sites', 'purge', '1'))).rejects.toThrow('not allowed to Purge')
    await expect(visit(() => rowAction('/ra2', 'sites', 'pause', '99'))).rejects.toThrow('no site 99')
    await expect(visit(() => rowAction('/ra2', 'sites', 'nope', '1'))).rejects.toThrow('sites has no row action nope')
    expect(ran).toBe(0)
  })

  test('work on a read-only resource: an action is not an edit', async () => {
    const { source, resource } = sites({ readOnly: true, rowActions: [pause] })

    definePanel({ theme, path: '/ra3', resources: [resource] })
    await settle(visit(() => rowAction('/ra3', 'sites', 'pause', '1')))
    expect(await states(source)).toEqual(['Blog:paused', 'Shop:paused'])
  })

  test('are checked when the resource is defined', () => {
    expect(() => sites({ rowActions: [pause, pause] })).toThrow('two row actions are named pause')
    expect(() => sites({ rowActions: [{ ...pause, when: true as never }] })).toThrow("when is a function of the row")
    expect(() => sites({ rowActions: [{ ...pause, name: 'two words' }] })).toThrow("a row action's name is a word")
    expect(() => sites({ resourceActions: [{ name: 'sync', label: 'Sync', run: () => {}, can: 'yes' as never }] })).toThrow("can is true, false or a function")
  })
})

describe('resource actions', () => {
  test('are buttons above the table, run as the visitor, and refused where can says no', async () => {
    const ran: unknown[] = []
    const { resource } = sites({
      resourceActions: [
        { name: 'sync', label: 'Sync now', run: (context) => void ran.push(context) },
        { name: 'wipe', label: 'Wipe', can: () => false, run: () => void ran.push('wiped') },
      ],
    })
    const { index } = await listed('/rs1', resource)

    expect(index.actions?.actions).toEqual([{ name: 'sync', label: 'Sync now' }])

    // As the button runs it: the action the page bound, its name bound to that, and the FormData a form posts.
    const button = (index.actions!.run as (...args: unknown[]) => Promise<unknown>).bind(null, 'sync')

    await settle(visit(() => button(new FormData())))
    await expect(visit(() => resourceAction('/rs1', 'sites', 'wipe'))).rejects.toThrow('not allowed to Wipe')
    expect(ran).toEqual([{ tenant: null }])
  })
})

describe('export', () => {
  const exported = (panel: ReturnType<typeof definePanel>, query = '') =>
    visit(
      () => (panel.export as (request: Request, context: { params: Promise<Record<string, unknown>> }) => Promise<Response>)(
        new Request(`http://panel.test${panel.path}/sites/export${query}`),
        { params: Promise.resolve({ resource: 'sites' }) },
      ),
      `http://panel.test${panel.path}/sites/export${query}`,
    )

  test("is the list's search and filters as CSV, every row, with the table's link to it", async () => {
    const rows: Site[] = Array.from({ length: 30 }, (_, index) => ({ id: index + 1, name: `Site ${index + 1}`, state: index % 2 ? 'paused' : 'running' }))
    const { resource } = sites({ export: { filename: 'all sites' }, perPage: 10 }, rows)
    const { panel, table } = await listed('/ex1', resource, { state: 'running' })

    expect(table.export).toBe('/ex1/sites/export?dir=asc&state=running')

    const response = await exported(panel, '?dir=asc&state=running')
    const text = await response.text()
    const lines = text.replace(/^﻿/, '').trimEnd().split('\r\n')

    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="all-sites.csv"')
    expect(lines[0]).toBe('Name,State')
    expect(lines.length).toBe(16)
    expect(lines.slice(1).every((line) => line.endsWith(',running'))).toBe(true)
  })

  test('quotes what needs it, and writes a formula as text', async () => {
    const { resource } = sites({ export: true }, [
      { id: 1, name: 'a, "quoted" one', state: 'running' },
      { id: 2, name: '=HYPERLINK("http://evil")', state: 'running' },
    ])
    const panel = definePanel({ theme, path: '/ex2', resources: [resource] })
    const lines = (await (await exported(panel)).text()).replace(/^﻿/, '').trimEnd().split('\r\n')

    expect(lines.slice(1)).toEqual(['"a, ""quoted"" one",running', `"'=HYPERLINK(""http://evil"")",running`])
  })

  test('is a 404 for a resource without it, or a visitor its can refuses, and the table offers no link', async () => {
    const plain = definePanel({ theme, path: '/ex3', resources: [sites().resource] })
    const refused = sites({ export: { can: false } }).resource

    expect(await exported(plain).then(() => false, isNotFoundSignal)).toBe(true)
    expect((await listed('/ex4', refused)).table.export).toBeUndefined()
    expect(await exported(definePanel({ theme, path: '/ex5', resources: [sites({ export: { can: false } }).resource] })).then(() => false, isNotFoundSignal)).toBe(true)
  })
})
