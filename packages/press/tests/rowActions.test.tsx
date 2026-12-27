// A row's own actions (Pause, Redeploy), a resource's (Sync now), and its list
// as CSV. Each is offered only to whom it may be, and asked again when it
// runs: what a menu offered is not a guard.

import { describe, expect, test } from 'bun:test'
import { isValidElement } from 'react'
import type { ReactNode } from 'react'
import * as z from 'zod'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { refuse } from '@rsc-kit/core/action'
import { sectionComponent } from '@rsc-kit/core/section'
import { resourceAction, resourceActionInput, rowAction, rowActionInput, saveRecord } from './acting'
import { definePanel } from '../src/admin/panel'
import type { AdminTheme, IndexButtonsProps, TableProps } from '../src/admin/theme'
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

const visit = <T,>(run: () => Promise<T>, url = 'http://panel.test/admin') =>
  withRequest(new Request(url), () => withCache(run))

// A run that is let through flashes a toast, which wants a response no test has.
const settle = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    () => undefined,
  )

const states = async (source: ReturnType<typeof sites>['source']) =>
  (await source.list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, { tenant: null })).rows.map(
    (row) => `${row.name}:${row.state}`,
  )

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
    const component = (sectionComponent(node.type) ?? node.type) as (props: unknown) => ReactNode

    await drawnBy(await component(props), drawn, themed)
    return
  }

  for (const value of Object.values(props)) await drawnBy(value as ReactNode, drawn, themed)
}

/** The list page's buttons and Table props, as the theme is handed them. */
async function listed(
  path: string,
  resource: ReturnType<typeof sites>['resource'],
  search: Record<string, unknown> = {},
) {
  const captured: AdminTheme = { ...theme }
  const themed = new Map<unknown, string>()

  for (const key of ['Page', 'IndexButtons', 'Table'] as const) {
    const named = () => null
    captured[key] = named as never
    themed.set(named, key)
  }

  const panel = definePanel({ theme: captured, path, resources: [resource] })
  const drawn = new Map<string, Record<string, unknown>>()
  const Index = panel.Index as (props: unknown) => ReactNode

  await visit(() =>
    drawnBy(
      Index({
        params: Promise.resolve({ resource: 'sites' }),
        searchParams: Promise.resolve({ dir: 'asc', page: 1, ...search }),
      }),
      drawn,
      themed,
    ),
  )

  // A themed piece's props are walked on: the page's buttons and its table are slots of it.
  return {
    panel,
    index: drawn.get('IndexButtons') as unknown as IndexButtonsProps,
    table: drawn.get('Table') as unknown as TableProps,
  }
}

const pause = {
  name: 'pause',
  label: 'Pause',
  done: 'paused',
  when: (row: Site) => row.state === 'running',
  run: (row: Site) => void (row.state = 'paused'),
}

describe('row actions', () => {
  test('are handed to the theme with their icon, as bulk and resource actions are', async () => {
    const Icon = () => null
    const run = () => {}
    const { resource } = sites({
      rowActions: [{ ...pause, icon: Icon }],
      bulkActions: [{ name: 'wake', label: 'Wake', icon: Icon, run }],
      resourceActions: [{ name: 'sync', label: 'Sync', icon: Icon, run }],
    })
    const { table, index } = await listed('/ra-icon', resource)

    expect(
      [table.rowActions!.actions[0], table.bulk!.actions[0], index.actions!.actions[0]].map(
        (action) => (action!.icon as { type: unknown }).type,
      ),
    ).toEqual([Icon, Icon, Icon])
  })

  test('are offered on the rows their when fits, and run on the row asked for', async () => {
    const { source, resource } = sites({ rowActions: [pause] })
    const { table } = await listed('/ra1', resource)

    expect(table.rowActions?.actions).toEqual([{ name: 'pause', label: 'Pause', destructive: false }])
    expect(table.rows.map((row) => [row.id, row.actions])).toEqual([
      ['1', ['pause']],
      ['2', []],
    ])

    await settle(visit(() => rowAction('/ra1', 'sites', 'list', 'pause', '1')))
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
    await expect(visit(() => rowAction('/ra2', 'sites', 'list', 'pause', '2'))).rejects.toThrow(
      'Pause is not offered for this site',
    )
    await expect(visit(() => rowAction('/ra2', 'sites', 'list', 'purge', '1'))).rejects.toThrow('not allowed to Purge')
    await expect(visit(() => rowAction('/ra2', 'sites', 'list', 'pause', '99'))).rejects.toThrow('no site 99')
    await expect(visit(() => rowAction('/ra2', 'sites', 'list', 'nope', '1'))).rejects.toThrow(
      'sites has no row action nope',
    )
    expect(ran).toBe(0)
  })

  test('work on a read-only resource: an action is not an edit', async () => {
    const { source, resource } = sites({ readOnly: true, rowActions: [pause] })

    definePanel({ theme, path: '/ra3', resources: [resource] })
    await settle(visit(() => rowAction('/ra3', 'sites', 'list', 'pause', '1')))
    expect(await states(source)).toEqual(['Blog:paused', 'Shop:paused'])
  })

  test('are checked when the resource is defined', () => {
    expect(() => sites({ rowActions: [pause, pause] })).toThrow('two row actions are named pause')
    expect(() => sites({ rowActions: [{ ...pause, when: true as never }] })).toThrow('when is a function of the row')
    expect(() => sites({ rowActions: [{ ...pause, name: 'two words' }] })).toThrow("a row action's name is a word")
    expect(() =>
      sites({ resourceActions: [{ name: 'sync', label: 'Sync', run: () => {}, can: 'yes' as never }] }),
    ).toThrow('can is true, false or a function')
    expect(() =>
      sites({ resourceActions: [{ name: 'sync', label: 'Sync', run: () => {}, destructive: 'yes' as never }] }),
    ).toThrow('destructive is true or false')
  })
})

describe('a row action that asks for input', () => {
  const reply = {
    name: 'reply',
    label: 'Reply',
    input: z.object({ message: z.string().min(3) }),
    fields: { message: { type: 'textarea' as const } },
  }

  test("is offered with its form's fields, and the table is handed what posts it", async () => {
    const { resource } = sites({ rowActions: [{ ...reply, run: () => {} }] })
    const { table } = await listed('/ri1', resource)
    const [offered] = table.rowActions!.actions

    expect(offered!.fields!.map((field) => [field.name, field.type, field.required])).toEqual([
      ['message', 'textarea', true],
    ])
    expect(typeof table.rowActions!.submit).toBe('function')
  })

  test("runs with the values its schema checked, and a refusal is that field's, with nothing run", async () => {
    const said: unknown[] = []
    const { resource } = sites({
      rowActions: [
        {
          ...reply,
          run: (row: Site, _context: unknown, input: { message: string }) => void said.push([row.name, input.message]),
        },
      ],
    })

    definePanel({ theme, path: '/ri2', resources: [resource] })

    const short = new FormData()

    short.set('message', 'hi')
    await expect(visit(() => rowActionInput('/ri2', 'sites', 'list', 'reply', '1', short))).rejects.toMatchObject({
      errors: { message: [expect.any(String)] },
    })
    expect(said).toEqual([])

    const typed = new FormData()

    typed.set('message', 'On it.')
    await settle(visit(() => rowActionInput('/ri2', 'sites', 'list', 'reply', '1', typed)))
    expect(said).toEqual([['Blog', 'On it.']])
  })

  test('is never run without its input, and one without input is never posted a form', async () => {
    let ran = 0
    const { resource } = sites({
      rowActions: [
        { ...reply, run: () => void ran++ },
        { ...pause, run: () => void ran++ },
      ],
    })

    definePanel({ theme, path: '/ri3', resources: [resource] })

    const typed = new FormData()

    typed.set('message', 'On it.')
    await expect(visit(() => rowAction('/ri3', 'sites', 'list', 'reply', '1'))).rejects.toThrow(
      'Reply asks for input first',
    )
    await expect(visit(() => rowActionInput('/ri3', 'sites', 'list', 'pause', '1', typed))).rejects.toThrow(
      'Pause asks for no input',
    )
    expect(ran).toBe(0)
  })

  test('asks can and when again, and finds the row as the visitor', async () => {
    let ran = 0
    const { resource } = sites({
      rowActions: [
        { ...reply, when: (row: Site) => row.state === 'running', run: () => void ran++ },
        { ...reply, name: 'note', label: 'Note', can: false, run: () => void ran++ },
      ],
    })

    definePanel({ theme, path: '/ri4', resources: [resource] })

    const typed = new FormData()

    typed.set('message', 'On it.')
    await expect(visit(() => rowActionInput('/ri4', 'sites', 'list', 'reply', '2', typed))).rejects.toThrow(
      'Reply is not offered for this site',
    )
    await expect(visit(() => rowActionInput('/ri4', 'sites', 'list', 'note', '1', typed))).rejects.toThrow(
      'not allowed to Note',
    )
    await expect(visit(() => rowActionInput('/ri4', 'sites', 'list', 'reply', '99', typed))).rejects.toThrow(
      'no site 99',
    )
    expect(ran).toBe(0)
  })

  test('is checked when the resource is defined', () => {
    expect(() => sites({ rowActions: [{ ...reply, input: { message: 'string' } as never, run: () => {} }] })).toThrow(
      "reply's input is a schema",
    )
    expect(() => sites({ rowActions: [{ ...pause, fields: { message: {} } }] })).toThrow(
      'pause has fields and no input',
    )
    expect(() =>
      sites({
        rowActions: [
          {
            ...reply,
            fields: { message: { type: 'custom', component: (() => null) as never, layout: 'full' } },
            run: () => {},
          },
        ],
      }),
    ).toThrow("an action's input is drawn in a sheet, without files")
  })
})

describe('resource actions', () => {
  test('one with input is drawn with its form, and run with what its schema let through', async () => {
    const ran: unknown[] = []
    const invite = {
      name: 'invite',
      label: 'Invite',
      description: 'They get an email.',
      input: z.object({ email: z.email(), role: z.enum(['admin', 'staff']).default('staff'), note: z.string() }),
      fields: { note: { type: 'textarea', placeholder: 'Welcome' } },
      values: () => ({ note: 'Hello' }),
      run: (_: unknown, input: unknown) => void ran.push(input),
    } as const
    const { resource } = sites({ resourceActions: [invite] })
    const { index } = await listed('/rsi', resource)
    const { input } = index.actions!.actions[0]!

    expect(input).toMatchObject({
      title: 'Invite',
      submit: 'Invite',
      description: 'They get an email.',
      start: { role: 'staff', note: 'Hello' },
    })
    expect(input!.fields.map((field) => [field.name, field.type, field.placeholder])).toEqual([
      ['email', 'email', undefined],
      ['role', 'select', undefined],
      ['note', 'textarea', 'Welcome'],
    ])

    const form = (email: string) => {
      const data = new FormData()

      for (const [key, value] of Object.entries({ email, role: 'admin', note: 'Hi' })) data.append(key, value)

      return data
    }

    // Never without its form, and nothing ran when the schema refused.
    await expect(visit(() => resourceAction('/rsi', 'sites', 'invite'))).rejects.toThrow('asks for input first')
    await expect(visit(() => resourceActionInput('/rsi', 'sites', 'invite', form('nobody')))).rejects.toThrow()
    expect(ran).toEqual([])

    await settle(visit(() => resourceActionInput('/rsi', 'sites', 'invite', form('ada@example.com'))))
    expect(ran).toEqual([{ email: 'ada@example.com', role: 'admin', note: 'Hi' }])

    // can is asked again when it runs.
    const refused = sites({ resourceActions: [{ ...invite, can: () => false }] })

    await listed('/rsi2', refused.resource)
    await expect(visit(() => resourceActionInput('/rsi2', 'sites', 'invite', form('ada@example.com')))).rejects.toThrow(
      'not allowed to Invite',
    )
    expect(ran).toHaveLength(1)

    expect(() => sites({ resourceActions: [{ ...invite, input: undefined }] as never })).toThrow('no input')
    expect(() => sites({ resourceActions: [{ ...invite, input: {} }] as never })).toThrow('input is a schema')
  })

  test('a create refused in words keeps New, and says them to a save that got past it', async () => {
    const words = 'You have 2 sites, the most there can be.'
    const { resource, source } = sites({ can: { create: async () => words } })
    const { index } = await listed('/full', resource)

    expect(index.create).toMatchObject({ href: '/full/sites/new', blocked: words })

    const form = new FormData()
    form.append('name', 'Docs')
    form.append('state', 'running')

    await expect(visit(() => saveRecord('/full', 'sites', null, form))).rejects.toThrow(words)
    expect(await states(source)).toEqual(['Blog:running', 'Shop:paused'])

    // A plain no still hides it, and so do no words at all.
    for (const [path, answer] of [
      ['/none', false],
      ['/blank', ''],
    ] as const)
      expect((await listed(path, sites({ can: { create: () => answer } }).resource)).index.create).toBeUndefined()
  })

  test('are buttons above the table, run as the visitor, and refused where can says no', async () => {
    const ran: unknown[] = []
    const { resource } = sites({
      resourceActions: [
        { name: 'sync', label: 'Sync now', run: (context) => void ran.push(context) },
        { name: 'wipe', label: 'Wipe', can: () => false, run: () => void ran.push('wiped') },
      ],
    })
    const { index } = await listed('/rs1', resource)

    expect(index.actions?.actions).toEqual([{ name: 'sync', label: 'Sync now', destructive: false }])

    // A destructive one is handed to the theme as one, to ask about first.
    const purging = sites({
      resourceActions: [{ name: 'purge', label: 'Purge bots', destructive: true, run: () => {} }],
    })

    expect((await listed('/rs1b', purging.resource)).index.actions?.actions).toEqual([
      { name: 'purge', label: 'Purge bots', destructive: true },
    ])

    // As the button runs it: the action the page bound, its name bound to that, and the FormData a form posts.
    const button = (index.actions!.run as (...args: unknown[]) => Promise<unknown>).bind(null, 'sync')

    await settle(visit(() => button(new FormData())))
    await expect(visit(() => resourceAction('/rs1', 'sites', 'wipe'))).rejects.toThrow('not allowed to Wipe')
    expect(ran).toEqual([{ tenant: null, timeZone: 'UTC' }])
  })
})

describe('export', () => {
  const exported = (panel: ReturnType<typeof definePanel>, query = '') =>
    visit(
      () =>
        (
          panel.export as (request: Request, context: { params: Promise<Record<string, unknown>> }) => Promise<Response>
        )(new Request(`http://panel.test${panel.path}/sites/export${query}`), {
          params: Promise.resolve({ resource: 'sites' }),
        }),
      `http://panel.test${panel.path}/sites/export${query}`,
    )

  test("is the list's search and filters as CSV, every row, with the table's link to it", async () => {
    const rows: Site[] = Array.from({ length: 30 }, (_, index) => ({
      id: index + 1,
      name: `Site ${index + 1}`,
      state: index % 2 ? 'paused' : 'running',
    }))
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
    expect(
      await exported(
        definePanel({ theme, path: '/ex5', resources: [sites({ export: { can: false } }).resource] }),
      ).then(() => false, isNotFoundSignal),
    ).toBe(true)
  })
})

describe('an action says its own words', () => {
  const drafted = <T,>(run: () => Promise<T>) =>
    withResponseDraft(() => withRequest(new Request('http://panel.test/admin'), () => withCache(run)))

  test("a destructive one's confirm is handed to the theme, and only a destructive one may say one", async () => {
    const purge = {
      name: 'purge',
      label: 'Purge',
      destructive: true,
      confirm: 'Every paused site goes.',
      run: () => {},
    }
    const { resource } = sites({
      rowActions: [{ ...pause, destructive: true, confirm: 'The site stops answering.' }],
      resourceActions: [purge],
      bulkActions: [{ ...purge, run: () => {} }],
    })
    const { index, table } = await listed('/cf1', resource)

    expect(index.actions?.actions).toEqual([
      { name: 'purge', label: 'Purge', destructive: true, confirm: 'Every paused site goes.' },
    ])
    expect(table.rowActions?.actions[0]?.confirm).toBe('The site stops answering.')
    expect(table.bulk?.actions.find((action) => action.name === 'purge')?.confirm).toBe('Every paused site goes.')

    expect(() => sites({ rowActions: [{ ...pause, confirm: 'Sure?' }] })).toThrow('is not destructive')
    expect(() => sites({ resourceActions: [{ ...purge, confirm: '' }] })).toThrow('confirm is the words it asks with')
  })

  test("a row action's describe and values are its sheet's, for each row it is offered on", async () => {
    const { resource } = sites({
      rowActions: [
        {
          name: 'rename',
          label: 'Rename',
          input: z.object({ name: z.string() }),
          when: (row: Site) => row.state === 'running',
          describe: (row: Site) => `Currently ${row.name}.`,
          values: (row: Site) => ({ name: row.name }),
          run: () => {},
        },
      ],
    })
    const { table } = await listed('/ds1', resource)

    expect(table.rows.map((row) => [row.id, row.inputs])).toEqual([
      ['1', { rename: { description: 'Currently Blog.', values: { name: 'Blog' } } }],
      ['2', undefined],
    ])
    expect(() => sites({ rowActions: [{ ...pause, describe: () => 'x' }] })).toThrow('it has no input')
  })

  test("refuse() is what the visitor reads; any other failure is the panel's own words", async () => {
    const { resource } = sites({
      resourceActions: [
        {
          name: 'slow',
          label: 'Slow',
          run: () => refuse('Too many at once - try in a minute.', undefined, { status: 429 }),
        },
        { name: 'broken', label: 'Broken', run: () => Promise.reject(new Error('connection refused at 10.0.0.4')) },
      ],
    })
    const panel = definePanel({ theme, path: '/rf1', resources: [resource] })

    expect(await drafted(() => panel.act.resource('sites', 'slow'))).toMatchObject({
      serverError: 'Too many at once - try in a minute.',
    })
    expect(await drafted(() => panel.act.resource('sites', 'broken'))).toMatchObject({
      serverError: 'Something went wrong.',
    })
  })
})

describe('panel.act', () => {
  const drafted = <T,>(run: () => Promise<T>) =>
    withResponseDraft(() => withRequest(new Request('http://panel.test/admin'), () => withCache(run)))

  test("runs the panel's actions as its pages do, checks and all, for an app's own tests", async () => {
    const said: unknown[] = []
    const { source, resource } = sites({
      rowActions: [
        pause,
        {
          name: 'note',
          label: 'Note',
          input: z.object({ text: z.string().min(3), loud: z.boolean() }),
          run: (row: Site, _context: unknown, input: { text: string; loud: boolean }) =>
            void said.push([row.name, input.text, input.loud]),
        },
      ],
      resourceActions: [{ name: 'sync', label: 'Sync', run: () => 'Synced.' }],
    })
    const panel = definePanel({ theme, path: '/ac1', resources: [resource] })

    expect(await drafted(() => panel.act.row('sites', 'pause', '1'))).not.toHaveProperty('serverError')
    expect(await states(source)).toEqual(['Blog:paused', 'Shop:paused'])
    // when is asked again: the row is paused now.
    expect((await drafted(() => panel.act.row('sites', 'pause', '1'))).serverError).toBeString()

    expect(await drafted(() => panel.act.row('sites', 'note', '2', { text: 'no' }))).toMatchObject({
      validationErrors: { text: [expect.any(String)] },
    })
    await drafted(() => panel.act.row('sites', 'note', '2', { text: 'Back soon', loud: true }))
    expect(said).toEqual([['Shop', 'Back soon', true]])

    expect(await drafted(() => panel.act.resource('sites', 'sync'))).not.toHaveProperty('serverError')
  })
})

describe('panel.act saves', () => {
  const drafted = <T,>(run: () => Promise<T>) =>
    withResponseDraft(() => withRequest(new Request('http://panel.test/admin'), () => withCache(run)))

  test('create, update and delete post what the pages do: checked, refused as an answer, sent where the page goes', async () => {
    const { source, resource } = sites({ can: { delete: (_context: unknown, row?: Site) => row?.name !== 'Blog' } })
    const panel = definePanel({ theme, path: '/as1', resources: [resource] })

    expect(await drafted(() => panel.act.create('sites', { name: 'Docs' }))).toMatchObject({
      validationErrors: { state: [expect.any(String)] },
    })
    expect(await drafted(() => panel.act.create('sites', { name: 'Docs', state: 'running' }))).toEqual({
      redirected: '/as1/sites',
    })
    expect(await drafted(() => panel.act.update('sites', '2', { name: 'Store', state: 'paused' }))).toEqual({
      redirected: '/as1/sites',
    })
    expect(await drafted(() => panel.act.delete('sites', '1'))).toHaveProperty('serverError')
    expect(await drafted(() => panel.act.delete('sites', '2'))).toEqual({ redirected: '/as1/sites' })
    expect(await states(source)).toEqual(['Blog:running', 'Docs:running'])
  })

  test('nobody the panel turns away may, told in the answer', async () => {
    const { source, resource } = sites({ version: 'name' })
    const panel = definePanel({ theme, path: '/as2', resources: [resource], authorize: () => false })

    expect(await drafted(() => panel.act.create('sites', { name: 'x', state: 'running' }))).toHaveProperty(
      'serverError',
    )
    expect(await drafted(() => panel.act.update('sites', '1', { name: 'x', state: 'running' }))).toHaveProperty(
      'serverError',
    )
    expect(await states(source)).toEqual(['Blog:running', 'Shop:paused'])
  })

  test('an update carries the version its page would have drawn', async () => {
    const { source, resource } = sites({ version: 'name' })
    const panel = definePanel({ theme, path: '/as3', resources: [resource] })

    expect(await drafted(() => panel.act.update('sites', '1', { name: 'News', state: 'paused' }))).toEqual({
      redirected: '/as3/sites',
    })
    expect(await states(source)).toEqual(['News:paused', 'Shop:paused'])
  })

  test('every kind of field is posted as its input would: rows, an object, pairs, a tick, a date and a moment', async () => {
    const saved: unknown[] = []
    const shape = z.object({
      title: z.string(),
      live: z.boolean(),
      count: z.number(),
      tags: z.array(z.enum(['a', 'b'])),
      lines: z.array(z.object({ sku: z.string(), quantity: z.number(), gift: z.boolean() })),
      address: z.object({ city: z.string(), country: z.string() }),
      headers: z.record(z.string(), z.string()),
      due: z.iso.date(),
      at: z.iso.datetime(),
    })
    const resource = defineResource<{ id: number; title: string }>()({
      name: 'parcels',
      key: 'id',
      title: 'title',
      source: {
        list: async () => ({ rows: [], total: 0 }),
        find: async () => null,
        create: async (values: z.infer<typeof shape>) => {
          saved.push(values)

          return { id: 1, title: values.title }
        },
        update: async () => ({ id: 1, title: 'x' }),
        delete: async () => {},
      },
      table: (col) => [col.text('title')],
      form: shape,
    })
    const panel = definePanel({ theme, path: '/as4', resources: [resource] })
    const given = {
      title: 'Lamp',
      live: true,
      count: 3,
      tags: ['a', 'b'],
      lines: [
        { sku: 'LMP-1', quantity: 2, gift: false },
        { sku: 'LMP-2', quantity: 1, gift: true },
      ],
      address: { city: 'Kingston', country: 'JM' },
      headers: { 'x-one': '1', 'x-two': '2' },
      due: '2026-12-31',
      at: '2026-12-31T09:00:00Z',
    }

    expect(await drafted(() => panel.act.create('parcels', given))).toEqual({ redirected: '/as4/parcels' })
    expect(saved).toEqual([given])

    await drafted(() =>
      panel.act.create('parcels', { ...given, due: new Date('2026-12-31'), at: new Date('2026-12-31T09:00:00Z') }),
    )
    expect(saved[1]).toMatchObject({ due: '2026-12-31', at: '2026-12-31T09:00:00.000Z' })
  })
})

describe('a read-only resource', () => {
  test('lists from a source that only lists and finds, with no form, and refuses a save', async () => {
    const rows: Site[] = [{ id: 1, name: 'Blog', state: 'running' }]
    const resource = defineResource<Site>()({
      name: 'logs',
      key: 'id',
      title: 'name',
      readOnly: true,
      source: {
        list: async () => ({ rows, total: rows.length }),
        find: async (id) => rows.find((row) => String(row.id) === id) ?? null,
      },
      table: (col) => [col.text('name')],
      rowActions: [pause],
    })

    expect(resource.can).toEqual({})
    await expect(resource.source.create({}, { tenant: null })).rejects.toThrow('[press] logs is read-only')

    const panel = definePanel({ theme, path: '/ro1', resources: [resource] })

    await drafted(() => panel.act.row('logs', 'pause', '1'))
    expect(rows[0]!.state).toBe('paused')
  })

  test('still filters by the enums a form names', () => {
    const resource = defineResource<Site>()({
      name: 'logs',
      key: 'id',
      title: 'name',
      readOnly: true,
      source: { list: async () => ({ rows: [], total: 0 }), find: async () => null },
      table: (col) => [col.text('name')],
      form: z.object({ state: z.enum(['running', 'paused']) }),
      filters: ['state'],
    })

    expect(resource.filters.map((filter) => [filter.key, filter.type])).toEqual([['state', 'select']])
  })

  const drafted = <T,>(run: () => Promise<T>) =>
    withResponseDraft(() => withRequest(new Request('http://panel.test/admin'), () => withCache(run)))
})
