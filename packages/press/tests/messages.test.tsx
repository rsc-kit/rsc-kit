// The words press draws of its own, in the app's language: English unless
// the panel is given others, an object or a function of the url's params,
// merged over English one key at a time and handed to the theme - and to
// the actions, whose toasts and refusals are drawn in the same words.

import { describe, expect, test } from 'bun:test'
import { isValidElement } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { ActionValidationError } from '@rsc-kit/core/action'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { sectionComponent } from '@rsc-kit/core/section'
import { saveRecord } from './acting'
import { definePanel } from '../src/admin/panel'
import { english, format, lowered } from '../src/admin/messages'
import type { Messages } from '../src/admin/messages'
import type { AdminTheme, FormProps, IndexButtonsProps, PageProps, ShellProps, TableProps } from '../src/admin/theme'
import { memorySource } from '../src/memory'
import { defineResource } from '../src/resource'
import { DataTable } from '../src/shadcn/data-table'
import { PressMessages, refusedIn } from '../src/shadcn/messages'
import { ResourceForm } from '../src/shadcn/resource-form'
import { theme } from './theme'

type Category = { id: number; name: string }
type Product = { id: number; name: string; categoryId: number }

const categoryForm = z.object({ name: z.string() })
const productForm = z.object({ name: z.string(), categoryId: z.number().int() })

const categories = () =>
  defineResource<Category>()({
    name: 'categories',
    key: 'id',
    title: 'name',
    source: memorySource<Category, z.infer<typeof categoryForm>>([{ id: 1, name: 'Lamps' }], 'id', (id, values) => ({
      id,
      ...values,
    })),
    table: (col) => [col.text('name')],
    form: categoryForm,
  })

const products = () =>
  defineResource<Product>()({
    name: 'products',
    key: 'id',
    title: 'name',
    source: memorySource<Product, z.infer<typeof productForm>>(
      [{ id: 1, name: 'Arc', categoryId: 1 }],
      'id',
      (id, values) => ({ id, ...values }),
    ),
    table: (col) => [col.text('name')],
    form: productForm,
    fields: { categoryId: { relation: 'categories' } },
  })

const french: Partial<Messages> = {
  locale: 'fr',
  newRecord: 'Nouveau {singular}',
  createSubmit: 'Créer',
  cancel: 'Annuler',
  search: 'Rechercher des {plural}…',
  page: 'Page {page} sur {pages}',
  relationUnlisted: 'Choisissez parmi les {plural} de la liste.',
}

/** The props the panel handed each themed piece it reached, the async parts awaited. */
async function drawnBy(node: ReactNode, drawn: Map<unknown, Record<string, unknown>>): Promise<void> {
  if (Array.isArray(node)) {
    for (const child of node) await drawnBy(child, drawn)
    return
  }

  if (!isValidElement(node)) return

  const props = node.props as Record<string, unknown>

  if (Object.values(captured).includes(node.type as never)) {
    drawn.set(node.type, props)
    // A page's slots are drawn in boundaries of their own, under it.
    if (node.type === Page) for (const value of Object.values(props)) await drawnBy(value as ReactNode, drawn)
    return
  }

  if (typeof node.type === 'function') {
    const component = (sectionComponent(node.type) ?? node.type) as (props: unknown) => ReactNode

    await drawnBy(await component(props), drawn)
    return
  }

  for (const value of Object.values(props)) await drawnBy(value as ReactNode, drawn)
}

const Form = () => null
const Page = (_: PageProps) => null
const IndexButtons = () => null
const Table = () => null
const captured: AdminTheme = { ...theme, Form, Page, IndexButtons, Table }

/** What the create page hands the theme's Form, at this url. */
async function createdAt(
  panel: ReturnType<typeof definePanel>,
  url: string,
  params: Record<string, string>,
): Promise<FormProps & Pick<PageProps, 'title' | 'description'>> {
  const drawn = new Map<unknown, Record<string, unknown>>()

  await withRequest(new Request(`http://panel.test${url}`), () =>
    withCache(() =>
      drawnBy(
        (panel.Create as (props: unknown) => ReactNode)({
          params: Promise.resolve(params),
          searchParams: Promise.resolve({}),
        }),
        drawn,
      ),
    ),
  )

  const { title, description } = drawn.get(Page) as unknown as PageProps

  return { ...(drawn.get(Form) as unknown as FormProps), title, description }
}

describe('a panel given no messages', () => {
  test('draws in English, and hands the theme the whole English set', async () => {
    const panel = definePanel({ theme: captured, path: '/m-english', resources: [products(), categories()] })
    const form = await createdAt(panel, '/m-english/products/new', { resource: 'products' })

    expect(form.title).toBe('New product')
    expect(form.description).toBe('Add one to products.')
    expect(form.submit).toBe('Create product')
    expect(form.messages).toEqual(english)
  })

  test('asks the theme to warn about unsaved changes, unless it is told not to', async () => {
    const asks = definePanel({ theme: captured, path: '/m-asks', resources: [products(), categories()] })
    const silent = definePanel({
      theme: captured,
      path: '/m-silent',
      resources: [products(), categories()],
      unsavedChanges: false,
    })

    expect((await createdAt(asks, '/m-asks/products/new', { resource: 'products' })).unsavedChanges).toBe(true)
    expect((await createdAt(silent, '/m-silent/products/new', { resource: 'products' })).unsavedChanges).toBe(false)
  })

  test('the layout draws at once, its Shell handed English', () => {
    const shell = definePanel({ theme, path: '/m-shell', resources: [products(), categories()] }).Layout({
      children: null,
    }) as ReactElement<ShellProps>

    expect(shell.type).toBe(theme.Shell)
    expect(shell.props.messages).toEqual(english)
  })
})

describe('a panel given an object', () => {
  test('overrides only the keys it names', async () => {
    const panel = definePanel({
      theme: captured,
      path: '/m-object',
      resources: [products(), categories()],
      messages: french,
    })
    const form = await createdAt(panel, '/m-object/products/new', { resource: 'products' })

    expect(form.title).toBe('Nouveau product')
    expect(form.submit).toBe('Créer')
    // Not given, so English.
    expect(form.description).toBe('Add one to products.')
    expect(form.messages.saveChanges).toBe('Save changes')
    expect(form.messages.cancel).toBe('Annuler')
  })

  test('ignores a key press does not have, and a value that is not a string', async () => {
    const panel = definePanel({
      theme,
      path: '/m-odd',
      resources: [products(), categories()],
      messages: { nonsense: 'x', cancel: 3 } as never,
    })
    const shell = panel.Layout({ children: null }) as ReactElement<ShellProps>

    expect(shell.props.messages).toEqual(english)
  })

  test('the composed words name the resource as it says itself, with {Singular}', async () => {
    const panel = definePanel({
      theme: captured,
      path: '/m-upper',
      resources: [products(), categories()],
      messages: { newRecord: 'Neues {Singular}' },
    })

    expect((await createdAt(panel, '/m-upper/products/new', { resource: 'products' })).title).toBe('Neues Product')
  })
})

describe('a panel given a function', () => {
  const asked: Record<string, string>[] = []
  const panel = definePanel({
    theme: captured,
    path: '/[locale]/m-admin',
    resources: [products(), categories()],
    messages: async (params) => {
      asked.push(params)

      return params.locale === 'fr' ? french : {}
    },
  })

  test("is handed the url's params, and its answer reaches the page", async () => {
    const form = await createdAt(panel, '/fr/m-admin/products/new', { locale: 'fr', resource: 'products' })

    expect(asked).toContainEqual({ locale: 'fr' })
    expect(form.title).toBe('Nouveau product')
    expect((await createdAt(panel, '/en/m-admin/products/new', { locale: 'en', resource: 'products' })).title).toBe(
      'New product',
    )
  })

  test('the layout waits for them, and hands them to the Shell', async () => {
    const drawn = new Map<unknown, ShellProps>()
    const Shell = (_props: ShellProps) => null
    const layout = definePanel({
      theme: { ...theme, Shell },
      path: '/[locale]/m-layout',
      resources: [products(), categories()],
      messages: () => french,
    }).Layout

    await withRequest(new Request('http://panel.test/fr/m-layout'), () =>
      withCache(async () => {
        const element = layout({ children: null, params: Promise.resolve({ locale: 'fr' }) }) as ReactElement
        const shell = await (element.type as (props: unknown) => Promise<ReactElement<ShellProps>>)(element.props)

        drawn.set(shell.type, shell.props)
      }),
    )

    expect(drawn.get(Shell)?.messages.cancel).toBe('Annuler')
  })

  test("an action's refusal is in the words of the url it was bound under", async () => {
    const data = new FormData()

    data.append('name', 'Desk')
    data.append('categoryId', '99')

    const refused = await saveRecord('/fr/m-admin', 'products', null, data).catch((error: unknown) => error)

    expect(refused).toBeInstanceOf(ActionValidationError)
    expect((refused as ActionValidationError).errors).toEqual({
      categoryId: ['Choisissez parmi les categories de la liste.'],
    })

    const english = await saveRecord('/en/m-admin', 'products', null, data).catch((error: unknown) => error)

    expect((english as ActionValidationError).errors).toEqual({ categoryId: ['Choose one of the listed categories.'] })
  })
})

describe('the shadcn theme', () => {
  const table = (messages: Messages): TableProps => ({
    mode: 'client',
    href: '/admin/products',
    columns: [{ key: 'name', label: 'Name', sortable: true, searchable: true, visible: true }],
    rows: [],
    total: 0,
    perPage: 10,
    query: { q: '', dir: 'asc', page: 1, filters: {} },
    filters: [],
    noun: { one: 'Product', many: 'Products' },
    messages,
  })

  test('draws the words it is handed in the table', () => {
    const html = renderToStaticMarkup(<DataTable {...table({ ...english, ...french })} />)

    expect(html).toContain('placeholder="Rechercher des products…"')
    expect(html).toContain('Page 1 sur 1')
    expect(html).not.toContain('Search products…')
  })

  test('a client component below PressMessages reads them, and without one it is English', () => {
    // A form with no select: its control loads lazily, which a static render cannot wait for.
    const form = (
      <ResourceForm
        action={async () => undefined}
        fields={categories().fields}
        values={{}}
        submit="Créer"
        cancel="/admin/categories"
      />
    )

    expect(renderToStaticMarkup(<PressMessages messages={french}>{form}</PressMessages>)).toContain('Annuler')
    expect(renderToStaticMarkup(form)).toContain('Cancel')
  })

  test('an index page is handed them as well, as every themed part but Loading is', async () => {
    const panel = definePanel({
      theme: captured,
      path: '/m-index',
      resources: [products(), categories()],
      messages: french,
    })
    const drawn = new Map<unknown, Record<string, unknown>>()

    await withRequest(new Request('http://panel.test/m-index/products'), () =>
      withCache(() =>
        drawnBy(
          (panel.Index as (props: unknown) => ReactNode)({
            params: Promise.resolve({ resource: 'products' }),
            searchParams: Promise.resolve({ dir: 'asc', page: 1 }),
          }),
          drawn,
        ),
      ),
    )

    const buttons = drawn.get(IndexButtons) as unknown as IndexButtonsProps

    expect(buttons.create?.label).toBe('Nouveau product')
    expect(buttons.messages.locale).toBe('fr')
    expect((drawn.get(Page) as { messages: { locale: string } }).messages.locale).toBe('fr')
  })
})

describe('format', () => {
  test('fills each {name}, and leaves one it is not given as written', () => {
    expect(format('New {singular}', { singular: 'product' })).toBe('New product')
    expect(format('{count} selected', { count: 3 })).toBe('3 selected')
    expect(format('Page {page} of {pages}', { page: 2 })).toBe('Page 2 of {pages}')
  })
})

describe('a label inside a sentence', () => {
  test('is lowercased, except a word written with capitals', () => {
    expect(lowered('Order Lines')).toBe('order lines')
    expect(lowered('API keys')).toBe('API keys')
    expect(lowered('SKUs')).toBe('SKUs')
    expect(lowered('Écoles')).toBe('écoles')
  })
})

describe('a form refused by something in front of the app', () => {
  const german = {
    ...english,
    tooManyAttempts: 'Zu viele Versuche. In {seconds} Sekunden erneut versuchen.',
    tooManyAttemptsLater: 'Zu viele Versuche. Später erneut versuchen.',
  }

  test("is said in the panel's words, with its wait", () => {
    expect(refusedIn(german, 'Too many attempts. Try again in 40 seconds.', 40)).toBe(
      'Zu viele Versuche. In 40 Sekunden erneut versuchen.',
    )
    expect(refusedIn(german, 'Too many attempts. Try again later.', null)).toBe(
      'Zu viele Versuche. Später erneut versuchen.',
    )
  })

  test("leaves the app's own refusal in the words the app wrote", () => {
    expect(refusedIn(german, 'Zu viele Anmeldeversuche.', undefined)).toBe('Zu viele Anmeldeversuche.')
    expect(refusedIn(german, undefined, undefined)).toBeUndefined()
  })
})
