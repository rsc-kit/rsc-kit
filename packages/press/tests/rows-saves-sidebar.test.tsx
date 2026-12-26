// What a panel over prices in several currencies wants of a list, a save and
// the sidebar: money in the row's own currency and in cents, a save that goes
// somewhere other than the list, and links under headings some visitors see.

import { describe, expect, test } from 'bun:test'
import { isValidElement } from 'react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { isRedirectSignal } from '@rsc-kit/core/redirect'
import { withCache } from '@rsc-kit/core/cache'
import { FLASH_COOKIE, readFlash } from '../../core/src/flashCookie'
import { cookies, withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { withRevalidation } from '@rsc-kit/core/revalidate'
import * as actions from '../src/admin/actions'
import { english } from '../src/admin/messages'
import { definePanel } from '../src/admin/panel'
import type { NavItem } from '../src/admin/theme'
import { memorySource } from '../src/memory'
import { defineResource } from '../src/resource'
import { Cell } from '../src/shadcn/pages'
import { PanelNav } from '../src/shadcn/nav'
import { SidebarProvider } from '../src/shadcn/components/ui/sidebar'
import { theme } from './theme'

type Price = { id: number; name: string; amount: number | null; currency: string }

const rows: Price[] = [
  { id: 1, name: 'one', amount: 1999, currency: 'USD' },
  { id: 2, name: 'two', amount: 1999, currency: 'JPY' },
  { id: 3, name: 'three', amount: -1999, currency: 'KWD' },
  { id: 4, name: 'four', amount: null, currency: 'USD' },
]
const form = z.object({ name: z.string() })

function prices(extra: Record<string, unknown> = {}) {
  return defineResource<Price>()({
    name: 'prices',
    key: 'id',
    title: 'name',
    source: memorySource<Price, z.infer<typeof form>>(
      rows.map((row) => ({ ...row })),
      'id',
      (id, values) => ({ amount: 0, currency: 'USD', ...values, id: Number(id) }),
    ),
    table: (col) => [
      col
        .money('amount')
        .currency((row) => row.currency)
        .minorUnits(),
    ],
    form,
    ...extra,
  })
}

/** As a request does, with a response to set the toast's cookie on. */
const visit = <T,>(run: () => Promise<T>) =>
  withRequest(new Request('http://panel.test/admin', { method: 'POST' }), () =>
    withRevalidation(() => withResponseDraft(() => withCache(run))),
  )

/** Every element of one component in what a server component drew, its async parts awaited. */
async function found(node: ReactNode | Promise<ReactNode>, wanted: unknown): Promise<Record<string, any>[]> {
  const at = await node

  if (Array.isArray(at)) return (await Promise.all(at.map((one) => found(one, wanted)))).flat()
  if (!isValidElement(at)) return []

  const props = at.props as Record<string, any>

  if (at.type === wanted) return [props]
  if (typeof at.type === 'function') return found((at.type as (props: unknown) => ReactNode)(props), wanted)

  return (await Promise.all(Object.values(props).map((value) => found(value as ReactNode, wanted)))).flat()
}

describe('a money column', () => {
  test("is exported in its row's currency, out of minor units, and empty where there is no amount", async () => {
    const panel = definePanel({ theme, path: '/m1', resources: [prices({ export: true })] })
    const response = await visit(() =>
      (panel.export as (request: Request, about: unknown) => Promise<Response>)(
        new Request('http://panel.test/m1/prices/export'),
        { params: Promise.resolve({ resource: 'prices' }) },
      ),
    )

    // Yen has no smaller unit and a dinar has three digits of one; a negative stays a number.
    expect((await response.text()).split('\r\n')).toEqual(['Amount', '19.99', '1999', '-1.999', '', ''])
  })

  test('draws nothing for no amount, where it drew a zero', () => {
    const cell = (value: unknown, currency?: string) =>
      renderToStaticMarkup(
        <>{Cell({ format: 'money', value, messages: english, ...(currency ? { currency } : {}) })}</>,
      )

    expect(cell(null)).toBe('')
    expect(cell('')).toBe('')
    expect(cell(0)).toContain('$0.00')
    expect(cell(19.99, 'EUR')).toContain('€19.99')
  })

  test('is the only one with a currency', () => {
    expect(() => prices({ table: (col: any) => [col.text('name').minorUnits()] })).toThrow('name is not money')
    expect(() => prices({ table: (col: any) => [col.date('name').currency('EUR')] })).toThrow('name is not money')
  })
})

describe('saveMessage', () => {
  async function said(extra: Record<string, unknown>, path: string, id: string | null) {
    definePanel({ theme, path, resources: [prices(extra)] })

    const values = new FormData()
    values.append('name', 'new')

    return withRequest(new Request('http://panel.test/admin', { method: 'POST' }), () =>
      withRevalidation(() =>
        withResponseDraft(async () => {
          await withCache(() => actions.saveRecord(path, 'prices', id, null, values)).catch((error) => {
            if (!isRedirectSignal(error)) throw error
          })

          return readFlash((await cookies()).get(FLASH_COOKIE)?.value)
        }),
      ),
    )
  }

  const saveMessage = (row: Price, { created }: { created: boolean }) =>
    created ? { message: `${row.name} was refused.`, kind: 'error' } : row.id === 1 ? 'Told everyone.' : undefined

  test('is the toast after a save, with the kind it says, and the usual words where it says nothing', async () => {
    expect(await said({}, '/w1', null)).toEqual([{ message: 'Price created.', kind: 'success' }])
    expect(await said({ saveMessage }, '/w2', null)).toEqual([{ message: 'new was refused.', kind: 'error' }])
    expect(await said({ saveMessage }, '/w3', '1')).toEqual([{ message: 'Told everyone.', kind: 'success' }])
    expect(await said({ saveMessage }, '/w4', '2')).toEqual([{ message: 'Price saved.', kind: 'success' }])
    expect(await said({ saveMessage: 'Sent for review.' }, '/w5', '2')).toEqual([
      { message: 'Sent for review.', kind: 'success' },
    ])
  })

  test('is not for a resource that saves nothing', () => {
    expect(() => prices({ saveMessage, readOnly: true })).toThrow('saves nothing')
  })
})

describe('afterSave', () => {
  async function landed(resource: ReturnType<typeof prices>, path: string, id: string | null): Promise<string> {
    definePanel({ theme, path, resources: [resource] })

    const values = new FormData()
    values.append('name', 'new')

    return visit(async () => {
      try {
        return JSON.stringify(await actions.saveRecord(path, 'prices', id, null, values))
      } catch (error) {
        if (!isRedirectSignal(error)) throw error
        return (error as unknown as { location: string }).location
      }
    })
  }

  test('is the list unless said', async () => {
    expect(await landed(prices(), '/s1', '1')).toBe('/s1/prices')
    expect(await landed(prices(), '/s2', null)).toBe('/s2/prices')
  })

  test("is the record's own page, a new one's too, and the list for who may not edit it", async () => {
    expect(await landed(prices({ afterSave: 'edit' }), '/s3', '2')).toBe('/s3/prices/2')
    expect(await landed(prices({ afterSave: 'edit' }), '/s4', null)).toBe('/s4/prices/5')
    expect(await landed(prices({ afterSave: 'edit', can: { update: false } }), '/s5', null)).toBe('/s5/prices')
  })

  test('is what a function of the saved row says, under the panel or from the root', async () => {
    const afterSave = (row: Price, { created }: { created: boolean }) =>
      created ? `things/new?price=${row.id}` : `/pricing#${row.name}`

    expect(await landed(prices({ afterSave }), '/s6', null)).toBe('/s6/things/new?price=5')
    expect(await landed(prices({ afterSave }), '/s7', '1')).toBe('/pricing#new')
  })

  test('is refused a word it does not know, and a resource that saves nothing', () => {
    expect(() => prices({ afterSave: 'view' })).toThrow("afterSave is 'list', 'edit' or a function")
    expect(() => prices({ afterSave: 'edit', readOnly: true })).toThrow('saves nothing')
  })
})

describe('the header', () => {
  const Own = () => null
  const drawnIn = async (path: string, more: object) => {
    const panel = definePanel({
      theme: { ...theme, Shell: ({ header }: any) => header } as never,
      path,
      resources: [prices({})],
      ...more,
    })
    const Layout = panel.Layout as (props: unknown) => ReactNode

    return visit(() => found(Layout({ params: Promise.resolve({}), children: 'x' }), Own))
  }

  test("holds the app's own component, handed the tenant, for a visitor let in", async () => {
    const acme = { id: 'a', name: 'Acme' }
    const tenancy = { tenants: () => [acme], current: () => acme, switch: () => {} }

    expect(await drawnIn('/h1', { header: Own, tenancy })).toMatchObject([{ tenant: { id: 'a' } }])
    expect(await drawnIn('/h2', { header: Own })).toMatchObject([{ tenant: null }])
    expect(await drawnIn('/h3', { header: Own, authorize: () => false })).toEqual([])
    expect(await drawnIn('/h4', {})).toEqual([])
  })
})

describe('the sidebar', () => {
  async function navOf(path: string, nav: Parameters<typeof definePanel>[0]['nav'], more: object = {}) {
    const Nav = () => null
    const Breadcrumbs = () => null
    const Shell = ({ nav, crumbs }: any) => [nav, crumbs]
    const panel = definePanel({
      theme: { ...theme, Nav, Breadcrumbs, Shell } as never,
      path,
      resources: [prices({ group: 'Catalogue', ...more })],
      ...(nav ? { nav } : {}),
    })
    const Layout = panel.Layout as (props: unknown) => ReactNode
    const drawn = async (wanted: unknown) =>
      (await visit(() => found(Layout({ params: Promise.resolve({}), children: 'x' }), wanted))).at(-1)!

    return { items: (await drawn(Nav)).items as NavItem[], labels: (await drawn(Breadcrumbs)).labels }
  }

  test('says each item’s heading, and leaves out a link its can refuses, by name too', async () => {
    const { items, labels } = await navOf('/n1', [
      { label: 'Billing', href: 'billing', group: 'Settings', can: async () => false },
      { label: 'Limits', href: 'limits', can: false },
      { label: 'Team', href: 'team', group: 'Settings', can: () => true },
      { label: 'Help', href: 'https://help.test' },
    ])

    expect(items.map(({ label, href, group }) => [label, href, group])).toEqual([
      ['Dashboard', '/n1', undefined],
      ['Prices', '/n1/prices', 'Catalogue'],
      ['Team', '/n1/team', 'Settings'],
      ['Help', 'https://help.test', undefined],
    ])
    expect(labels).toMatchObject({ team: 'Team', prices: 'Prices' })
    expect(labels).not.toHaveProperty('billing')
  })

  test('leaves out a resource that says nav: false, which keeps its pages and its name', async () => {
    const { items, labels } = await navOf('/n2', undefined, { nav: false })

    expect(items.map(({ label }) => label)).toEqual(['Dashboard'])
    expect(labels).toMatchObject({ prices: 'Prices' })
  })

  test('draws the links with no heading first, then each heading once with a list it names', () => {
    const html = renderToStaticMarkup(
      <SidebarProvider>
        <ul>
          <PanelNav
            items={[
              { href: '/a', label: 'Products', kind: 'resource', group: 'Catalogue' },
              { href: '/b', label: 'Overview', kind: 'dashboard' },
              { href: '/c', label: 'Team', kind: 'link', group: 'Settings' },
              { href: '/d', label: 'Coupons', kind: 'resource', group: 'Catalogue' },
            ]}
          />
        </ul>
      </SidebarProvider>,
    )
    const order = ['Overview', 'Catalogue', 'Products', 'Coupons', 'Settings', 'Team'].map((word) =>
      html.indexOf(`>${word}<`),
    )

    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order).not.toContain(-1)
    expect(html.match(/>Catalogue</g)).toHaveLength(1)

    const id = html.match(/<div[^>]*id="([^"]*)"[^>]*>Catalogue</)?.[1]
    expect(html).toContain(`aria-labelledby="${id}"`)
  })
})
