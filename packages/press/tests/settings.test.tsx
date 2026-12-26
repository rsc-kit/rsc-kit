// One record and no list: its page is its form, and a save stays on it.

import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { DashboardProps, FormProps, IndexButtonsProps, ViewProps } from '../src/admin/theme'
import { memorySource } from '../src/memory'
import { defineResource, defineSettings } from '../src/resource'
import type { Resource } from '../src/resource'
import { deleteRecord, resourceAction, saveRecord } from './acting'
import { draw } from './draw'
import { theme } from './theme'

type Invoicing = { footer: string; termsDays: number; updatedBy: string }

const form = z.object({ footer: z.string().max(20), termsDays: z.number().int().min(1) })

let count = 0

function shop(extra: Record<string, unknown> = {}, others: Resource[] = []) {
  const path = `/settings${count++}`
  let stored: Invoicing = { footer: 'Thanks', termsDays: 30, updatedBy: 'ada' }
  const ran: string[] = []
  const settings = defineSettings<Invoicing>()({
    name: 'invoice-settings',
    description: 'For new invoices',
    source: {
      find: () => stored,
      update: (values) => {
        stored = { ...values, updatedBy: 'lin' }
      },
    },
    form,
    resourceActions: [{ name: 'test', label: 'Send a test', run: () => void ran.push('test') }],
    ...extra,
  })
  const drawn = {
    forms: [] as FormProps[],
    views: [] as ViewProps[],
    buttons: [] as IndexButtonsProps[],
    dashboards: [] as DashboardProps[],
    navs: [] as unknown[],
  }
  const into =
    <T,>(list: T[]) =>
    (props: T) => (list.push(props), null)
  const panel = definePanel({
    theme: {
      ...theme,
      Form: into(drawn.forms),
      View: into(drawn.views),
      IndexButtons: into(drawn.buttons),
      Dashboard: into(drawn.dashboards),
      Nav: into(drawn.navs),
      Cell: ({ value }: { value: unknown }) => String(value) as never,
    },
    path,
    resources: [settings, ...others],
  })

  return { path, panel, drawn, ran, stored: () => stored }
}

const visit = <T,>(url: string, run: () => Promise<T>) =>
  withResponseDraft(() => withRequest(new Request(`http://panel.test${url}`), () => withCache(run)))

const page = ({ path, panel }: ReturnType<typeof shop>) =>
  visit(`${path}/invoice-settings`, () =>
    draw(
      panel.Index({
        params: Promise.resolve({ resource: 'invoice-settings' }),
        searchParams: Promise.resolve({ dir: 'asc', page: 1 } as never),
      }),
    ),
  )

const opens = ({ path, panel }: ReturnType<typeof shop>, rest = '', id?: string) =>
  visit(`${path}/invoice-settings${rest}`, async () =>
    panel.middleware({ resource: 'invoice-settings', ...(id ? { id } : {}) }),
  ).then(
    () => true,
    (error) => (isNotFoundSignal(error) ? false : Promise.reject(error)),
  )

const save = ({ path }: ReturnType<typeof shop>, values: Record<string, string>, id = 'settings') => {
  const body = new FormData()

  for (const [name, value] of Object.entries(values)) body.set(name, value)

  return visit(`${path}/invoice-settings`, () => saveRecord(path, 'invoice-settings', id, body))
}

describe('settings', () => {
  test("draw their form at the resource's own url, on what is stored, with nowhere to cancel to", async () => {
    const made = shop()
    const drawn = JSON.stringify(await page(made))

    expect(drawn).toContain('Invoice settings')
    expect(drawn).toContain('For new invoices')
    expect(made.drawn.forms[0]!.values).toEqual({ footer: 'Thanks', termsDays: 30 })
    expect('cancel' in made.drawn.forms[0]!).toBe(false)
    // Its actions, and no New.
    expect(made.drawn.buttons[0]!.create).toBeUndefined()
    expect(made.drawn.buttons[0]!.actions!.actions.map(({ name }) => name)).toEqual(['test'])
  })

  test('are saved with their own checks, and the save stays on the page', async () => {
    const made = shop()

    await expect(save(made, { footer: 'Thanks', termsDays: '0' })).rejects.toThrow()
    expect(made.stored().termsDays).toBe(30)

    const went = await save(made, { footer: 'Cheers', termsDays: '14' }).then(
      () => null,
      (error: unknown) => error as { location?: string; url?: string },
    )

    expect(made.stored()).toEqual({ footer: 'Cheers', termsDays: 14, updatedBy: 'lin' })
    expect(JSON.stringify(went)).toContain(`${made.path}/invoice-settings"`)
  })

  test('are asked for a step at a time, sent by a button of their own and answered with what became of them', async () => {
    const sections = [
      { title: 'Footer', fields: ['footer'] },
      { title: 'Terms', fields: ['termsDays'] },
    ]
    const seen: unknown[] = []
    const made = shop({
      sections,
      steps: true,
      submit: 'Send for review',
      saveMessage: (row: Invoicing, how: unknown) => {
        seen.push(row, how)

        return `Kept by ${row.updatedBy}.`
      },
    })

    await page(made)
    expect(made.drawn.forms[0]).toMatchObject({ steps: true, sections, submit: 'Send for review' })

    await save(made, { footer: 'Cheers', termsDays: '14' }).catch(() => {})
    // The stored record, with what the form never sent.
    expect(seen).toMatchObject([{ footer: 'Cheers', updatedBy: 'lin' }, { created: false }])

    const plain = shop({ sections })

    await page(plain)
    expect(plain.drawn.forms[0]!.steps).toBeUndefined()
    expect(plain.drawn.forms[0]!.submit).toBe('Save changes')
    expect(() => shop({ steps: true })).toThrow('steps are its sections')
  })

  test('have no page under them, no other record, and nothing to delete', async () => {
    const made = shop()

    expect(await opens(made)).toBe(true)
    expect(await opens(made, '/new')).toBe(false)
    expect(await opens(made, '/settings', 'settings')).toBe(false)
    await expect(save(made, { footer: 'x', termsDays: '1' }, '7')).rejects.toThrow()
    await expect(
      visit(`${made.path}/invoice-settings`, () => deleteRecord(made.path, 'invoice-settings', 'list', 'settings')),
    ).rejects.toThrow()
    expect(made.stored().termsDays).toBe(30)
  })

  test('show their view to whoever may not save, and are not there without one', async () => {
    const seen = shop({ can: false, view: (col: any) => [col.text('footer')] })

    await page(seen)
    expect(seen.drawn.forms).toEqual([])
    expect(seen.drawn.views[0]!.entries).toMatchObject([{ key: 'footer' }])
    expect(await opens(seen)).toBe(true)
    await expect(save(seen, { footer: 'x', termsDays: '1' })).rejects.toThrow()

    expect(await opens(shop({ can: false }))).toBe(false)
  })

  test('are in the sidebar and not counted on the dashboard', async () => {
    const made = shop()

    await visit(made.path, () => draw(made.panel.Dashboard()))
    expect(made.drawn.dashboards[0]!.counts).toEqual([])

    const { nav } = (made.panel.Layout({ children: null }) as ReactElement<{ nav: ReactElement }>).props

    await visit(made.path, () => draw(nav))
    expect(JSON.stringify(made.drawn.navs)).toContain(`${made.path}/invoice-settings`)
  })

  test('run their actions', async () => {
    const made = shop()

    await visit(`${made.path}/invoice-settings`, () => resourceAction(made.path, 'invoice-settings', 'test'))
    expect(made.ran).toEqual(['test'])
  })

  test('are refused at startup where they cannot work', () => {
    expect(() => defineSettings()({ name: 'site', source: {} as never, form })).toThrow('find(context)')
    expect(() =>
      defineSettings()({
        name: 'site',
        source: { find: () => ({}), update: () => {} },
        form,
        can: { update: true } as never,
      }),
    ).toThrow('can is true, false or a function')

    const customers = (extra: Record<string, unknown>) =>
      defineResource<{ id: number; name: string }>()({
        name: 'customers',
        key: 'id',
        title: 'name',
        source: memorySource<{ id: number; name: string }, { name: string }>([], 'id', (id, values) => ({
          id,
          ...values,
        })),
        table: (col) => [col.text('name')],
        form: z.object({ name: z.string() }),
        ...extra,
      }) as Resource

    expect(() => shop({}, [customers({ fields: { name: { relation: 'invoice-settings' } } })])).toThrow('no list')
    expect(() => shop({}, [customers({ related: [{ resource: 'invoice-settings', by: 'id' }] })])).toThrow('no list')
  })

  test('say so when find answers nothing', async () => {
    const made = shop({ source: { find: () => null, update: () => {} } })

    await expect(opens(made)).rejects.toThrow("invoice-settings's find answered nothing")
  })
})
