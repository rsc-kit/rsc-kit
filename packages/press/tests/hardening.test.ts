import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import * as z from 'zod'
import { draw } from './draw'
import { fieldErrors, isActionValidationError } from '@rsc-kit/core/action'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { bulkRecords, saveRecord } from './acting'
import { definePanel } from '../src/admin/panel'
import { BULK_LIMIT } from '../src/resource'
import type { AdminTheme, FormProps, NavItem } from '../src/admin/theme'
import { defineBlock } from '../src/blocks'
import { dayOf, localOf } from '../src/dates'
import { submitForm } from './acting'
import { defineBlueprint, editable, valuesFor } from '../src/forms/blueprint'
import type { FormProps as BlueprintFormProps } from '../src/forms/theme'
import { digestOf, memoryInstallations } from '../src/installable'
import type { PluginManifest } from '../src/installable'
import { memorySource } from '../src/memory'
import { definePlugin } from '../src/plugin'
import type { RecordChange } from '../src/plugin'
import { defineResource, fieldsOf, parse, valuesFrom, WrittenError } from '../src/resource'
import type { Field, SourceContext, Tenant } from '../src/resource'
import { accepts, acceptsStored, admitsNothing, fileName, IMAGE_TYPES, sniff } from '../src/uploads'
import type { Storage } from '../src/uploads'
import { theme } from './theme'

const acme: Tenant = { id: 'acme', name: 'Acme' }

const form = (entries: [string, string | File][]) => {
  const data = new FormData()

  for (const [key, value] of entries) data.append(key, value)

  return data
}

/** A save ends in redirect(), which throws its signal: run it and keep going. */
const settle = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    () => undefined,
  )

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (isActionValidationError(error) ? error.errors : null),
  )

/** A file with these first bytes, whatever it is called and says it is. */
const file = (bytes: number[] | string, name: string, type: string) =>
  new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name, { type })

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]
const page = '<!doctype html><script>alert(1)</script>'

/** Storage that lists what it holds, and can take a file back. */
const bucket = (remove = true) => {
  const kept: string[] = []
  const storage: Storage = {
    async put(upload) {
      kept.push(`https://cdn.test/${upload.name}`)

      return kept.at(-1)!
    },
    ...(remove ? { remove: async (stored) => void kept.splice(kept.indexOf(stored), 1) } : {}),
  }

  return { kept, storage }
}

type Row = { id: number; name: string }

const categories = () =>
  defineResource<Row>()({
    name: 'categories',
    key: 'id',
    title: 'name',
    source: memorySource<Row, { name: string }>([{ id: 1, name: 'Lighting' }], 'id', (id, values) => ({
      id,
      ...values,
    })),
    table: (col) => [col.text('name')],
    form: z.object({ name: z.string() }),
  })

describe('an upload is what its bytes say, not what the sender says', () => {
  test('a type with a signature is read from the file', async () => {
    expect(await sniff(file(PNG, 'a', ''))).toBe('image/png')
    expect(await sniff(file([0xff, 0xd8, 0xff, 0xe0], 'a', ''))).toBe('image/jpeg')
    expect(await sniff(file('GIF89a...', 'a', ''))).toBe('image/gif')
    expect(await sniff(file('RIFF\0\0\0\0WEBPVP8 ', 'a', ''))).toBe('image/webp')
    expect(await sniff(file('\0\0\0\x1cftypavif\0\0\0\0avifmif1miaf', 'a', ''))).toBe('image/avif')
    expect(await sniff(file('\0\0\0\x1cftypmif1\0\0\0\0mif1avifmiaf', 'a', ''))).toBe('image/avif')
    expect(await sniff(file('\0\0\0\x18ftypisom\0\0\0\0isomiso2', 'a', ''))).toBeNull()
    expect(await sniff(file('%PDF-1.7', 'a', ''))).toBe('application/pdf')
    expect(await sniff(file(page, 'a', 'image/png'))).toBeNull()
  })

  test('a page of HTML sent as an image, or named as a PDF, is refused', async () => {
    expect(await accepts('image/png,image/jpeg', file(page, 'photo.png', 'image/png'))).toBe(false)
    expect(await accepts('image/*', file(page, 'photo.png', 'image/png'))).toBe(false)
    expect(await accepts('.pdf', file(page, 'report.pdf', 'text/html'))).toBe(false)
    expect(await accepts('application/pdf', file(PNG, 'report.pdf', 'application/pdf'))).toBe(false)

    expect(await accepts('image/png,image/jpeg', file(PNG, 'photo.png', 'image/png'))).toBe(true)
    expect(await accepts('image/*', file(PNG, 'photo.png', 'image/png'))).toBe(true)
    expect(await accepts('.pdf', file('%PDF-1.7', 'report.pdf', ''))).toBe(true)
  })

  test('a type with no signature is taken at its word when the list names it', async () => {
    expect(await accepts('.csv', file('a,b\n1,2', 'rows.csv', 'text/csv'))).toBe(true)
    expect(await accepts('text/plain', file('hello', 'notes.txt', 'text/plain'))).toBe(true)
    expect(await accepts('image/svg+xml', file('<svg/>', 'mark.svg', 'image/svg+xml'))).toBe(true)
    expect(await accepts('image/*,.svg', file('<svg/>', 'mark.svg', 'image/svg+xml'))).toBe(true)
    expect(await accepts('.csv', file('a,b', 'rows.txt', 'text/csv'))).toBe(false)
  })

  test('a wildcard takes only what the bytes can prove: not an SVG, not a page of HTML', async () => {
    expect(await accepts('image/*', file('<svg onload="alert(1)"/>', 'mark.svg', 'image/svg+xml'))).toBe(false)
    expect(await accepts('text/*', file(page, 'notes.html', 'text/html'))).toBe(false)
    expect(await accepts('text/*', file('hello', 'notes.txt', 'text/plain'))).toBe(false)
    expect(await accepts('application/*', file('%PDF-1.7', 'report.pdf', 'application/pdf'))).toBe(true)
  })

  test('an object in the bucket is checked by its bytes alone, whatever it was sent as', async () => {
    const pdf = file('%PDF-1.7', 'photo.png', 'image/png')
    const csv = file('a,b\n1,2', 'photo.png', 'image/png')
    const png = file(PNG, 'rows.csv', 'text/csv')

    expect(await acceptsStored(IMAGE_TYPES, png)).toBe(true)
    expect(await acceptsStored(IMAGE_TYPES, pdf)).toBe(false)
    expect(await acceptsStored(IMAGE_TYPES, csv)).toBe(false)
    expect(await acceptsStored('image/*', png)).toBe(true)
    expect(await acceptsStored('image/*', pdf)).toBe(false)
    expect(await acceptsStored('image/*', csv)).toBe(false)
    expect(await acceptsStored('.pdf', pdf)).toBe(true)
    expect(await acceptsStored('.jpg', png)).toBe(false)

    // Nothing to prove it by, and the list chose such a type.
    for (const accept of ['.csv', 'text/csv', 'image/svg+xml', 'image/png, .CSV'])
      expect(await acceptsStored(accept, csv)).toBe(true)

    // A type it does prove still has to be listed.
    expect(await acceptsStored('.csv', png)).toBe(false)
    expect(await acceptsStored('image/png,.csv', pdf)).toBe(false)
    expect(await acceptsStored(undefined, pdf)).toBe(true)
    expect(await acceptsStored(IMAGE_TYPES, new Blob([]))).toBe(false)
  })

  test('a field whose wildcard can take nothing is refused when it is defined', () => {
    const { storage } = bucket()
    const schema = z.object({ notes: z.url() })

    expect(admitsNothing('image/*,text/*,video/*')).toEqual(['text/*', 'video/*'])
    expect(() => fieldsOf(schema, { notes: { type: 'file', storage, accept: 'text/*' } })).toThrow('accepts text/*')
    expect(() => fieldsOf(schema, { notes: { type: 'file', storage, accept: 'text/csv,.csv' } })).not.toThrow()
  })

  test('an image field refuses it under the field, and stores nothing', async () => {
    const { kept, storage } = bucket()
    const schema = z.object({ cover: z.url() })
    const parsed = await parse(
      { schema, fields: fieldsOf(schema, { cover: { type: 'image', storage } }) },
      form([['cover', file(page, 'cover.png', 'image/png')]]),
    )

    expect(parsed).toEqual({ ok: false, errors: { cover: ['Choose a PNG, JPEG, WebP, GIF or AVIF image.'] } })
    expect(kept).toEqual([])
  })

  test('a stored name that is not percent-encoding is shown as it is', () => {
    expect(fileName('https://cdn.test/files/report%202.pdf?v=1')).toBe('report 2.pdf')
    expect(fileName('https://cdn.test/files/100%.pdf')).toBe('100%.pdf')
  })
})

describe('a change told to a plugin', () => {
  test('leaves out the fields the form marks write-only, in a block too', async () => {
    const seen: RecordChange[] = []
    const login = defineBlock({
      name: 'login',
      form: z.object({ label: z.string(), token: z.string() }),
      fields: { token: { writeOnly: true } },
      render: () => null,
    })
    const schema = z.object({
      name: z.string(),
      password: z.string().meta({ writeOnly: true }),
      pin: z.string(),
      body: z.array(z.any()),
    })
    const users = defineResource<Row>()({
      name: 'users',
      key: 'id',
      title: 'name',
      source: memorySource<Row, z.infer<typeof schema>>([], 'id', (id, values) => ({ id, name: values.name })),
      table: (col) => [col.text('name')],
      form: schema,
      fields: { pin: { writeOnly: true }, body: { blocks: [login] } },
    })

    expect(users.fields.filter((field) => field.writeOnly).map((field) => field.name)).toEqual(['password', 'pin'])

    definePanel({
      theme,
      path: '/h-told',
      resources: [users],
      plugins: [definePlugin({ name: 'log', onChange: (change) => void seen.push(change) })],
    })
    await settle(
      saveRecord(
        '/h-told',
        'users',
        null,
        form([
          ['name', 'Ada'],
          ['password', 'hunter2'],
          ['pin', '1234'],
          ['body.0.$type', 'login'],
          ['body.0.label', 'API'],
          ['body.0.token', 'sk-1'],
        ]),
      ),
    )

    expect(seen.map((change) => change.values)).toEqual([
      { name: 'Ada', body: [{ type: 'login', data: { label: 'API' } }] },
    ])
  })
})

describe('the layout', () => {
  /** A theme whose Nav and Breadcrumbs can be read back from what the layout hands the shell. */
  const reading: AdminTheme = { ...theme, Shell: (props) => props as never }

  /** What an element in the shell draws once its boundary resolves. */
  const resolved = async (element: unknown): Promise<ReactElement<Record<string, unknown>>> => {
    const boundary = element as ReactElement<{ children: ReactElement }>
    const inner = boundary.props.children

    return (inner.type as (props: unknown) => Promise<ReactElement<Record<string, unknown>>>)(inner.props)
  }

  const visit = <T>(run: () => Promise<T>) => withRequest(new Request('http://panel.test/admin'), () => withCache(run))

  test('names no resource to a visitor authorize refuses, in a panel that takes no installs', async () => {
    let allowed = false
    const panel = definePanel({ theme: reading, path: '/h-nav', resources: [categories()], authorize: () => allowed })
    const shell =
      (panel.Layout({ children: null }) as ReactElement).type === reading.Shell
        ? (
            panel.Layout({ children: null }) as ReactElement<{
              nav: ReactElement<{ fallback: ReactElement }>
              crumbs: ReactElement<{ fallback: ReactElement }>
            }>
          ).props
        : null

    // What shows before the answer names nothing either: it is sent to everyone.
    expect(JSON.stringify(shell!.nav.props.fallback.props)).not.toContain('Categories')
    expect(JSON.stringify(shell!.crumbs.props.fallback.props)).not.toContain('Categories')

    const refused = await visit(async () => [await resolved(shell!.nav), await resolved(shell!.crumbs)])

    expect(refused[0]!.props.items).toEqual([])
    expect(refused[1]!.props.labels).toEqual({})

    allowed = true

    const let_in = await visit(async () => [await resolved(shell!.nav), await resolved(shell!.crumbs)])

    expect((let_in[0]!.props.items as NavItem[]).map((item) => item.label)).toEqual(['Dashboard', 'Categories'])
    expect(let_in[1]!.props.labels).toEqual({ categories: 'Categories' })
  })

  test("lists the app's own links after the resources, under the panel unless they say otherwise, and names their page in the crumbs", async () => {
    let allowed = true
    const panel = definePanel({
      theme: reading,
      path: '/h-links',
      resources: [categories()],
      authorize: () => allowed,
      nav: [
        { label: 'Settings', href: 'settings' },
        { label: 'Help', href: '/help' },
        { label: 'Status', href: 'https://status.example.com' },
      ],
    })
    const shell = (panel.Layout({ children: null }) as ReactElement<{ nav: ReactElement; crumbs: ReactElement }>).props
    const [nav, crumbs] = await visit(async () => [await resolved(shell.nav), await resolved(shell.crumbs)])

    expect((nav!.props.items as NavItem[]).map(({ label, href, kind }) => [label, href, kind])).toEqual([
      ['Dashboard', '/h-links', 'dashboard'],
      ['Categories', '/h-links/categories', 'resource'],
      ['Settings', '/h-links/settings', 'link'],
      ['Help', '/help', 'link'],
      ['Status', 'https://status.example.com', 'link'],
    ])
    expect(crumbs!.props.labels).toEqual({ settings: 'Settings', categories: 'Categories' })

    // Nobody the panel refuses is shown them either.
    allowed = false

    expect((await visit(() => resolved(shell.nav))).props.items).toEqual([])
  })

  test("lists each plugin's links after the app's, in plugin order, by the same rules, and none to a visitor refused", async () => {
    let allowed = true
    const panel = definePanel({
      theme: reading,
      path: '/h-plugin-links',
      resources: [categories()],
      authorize: () => allowed,
      nav: [{ label: 'Settings', href: 'settings' }],
      plugins: [
        definePlugin({ name: 'reports', nav: [{ label: 'Reports', href: 'reports' }] }),
        definePlugin({
          name: 'help',
          nav: [
            { label: 'Help', href: '/help' },
            { label: 'Status', href: 'https://status.example.com' },
          ],
        }),
      ],
    })
    const shell = (panel.Layout({ children: null }) as ReactElement<{ nav: ReactElement; crumbs: ReactElement }>).props
    const [nav, crumbs] = await visit(async () => [await resolved(shell.nav), await resolved(shell.crumbs)])

    expect((nav!.props.items as NavItem[]).map(({ label, href, kind }) => [label, href, kind])).toEqual([
      ['Dashboard', '/h-plugin-links', 'dashboard'],
      ['Categories', '/h-plugin-links/categories', 'resource'],
      ['Settings', '/h-plugin-links/settings', 'link'],
      ['Reports', '/h-plugin-links/reports', 'link'],
      ['Help', '/help', 'link'],
      ['Status', 'https://status.example.com', 'link'],
    ])
    expect(crumbs!.props.labels).toEqual({ settings: 'Settings', reports: 'Reports', categories: 'Categories' })

    allowed = false

    expect((await visit(() => resolved(shell.nav))).props.items).toEqual([])
  })

  test("puts a plugin's relative link under the visitor's tenant in a panel with one in its url", async () => {
    const panel = definePanel({
      theme: reading,
      path: '/[team]/h-plugin-team',
      resources: [categories()],
      tenancy: { tenants: () => [acme], param: 'team' },
      plugins: [definePlugin({ name: 'reports', nav: [{ label: 'Reports', href: 'reports' }] })],
    })
    const shell = (
      panel.Layout({ children: null, params: Promise.resolve({ team: 'acme' }) }) as ReactElement<{
        nav: ReactElement
      }>
    ).props
    const nav = await withRequest(new Request('http://panel.test/acme/h-plugin-team'), () =>
      withCache(() => resolved(shell.nav)),
    )

    expect((nav.props.items as NavItem[]).find((item) => item.label === 'Reports')?.href).toBe(
      '/acme/h-plugin-team/reports',
    )
  })

  test('asks the app once per request who the visitor is and what is installed, however many parts draw', async () => {
    const asked = { authorize: 0, about: 0, current: 0, tenants: 0, installed: 0 }
    const store = memoryInstallations('h-once')
    const panel = definePanel({
      theme: reading,
      path: '/h-once',
      resources: [categories()],
      authorize: (_, ask) => (ask ? asked.about++ : asked.authorize++, true),
      user: () => ({ name: 'Ada' }),
      tenancy: { tenants: () => (asked.tenants++, [acme]), current: () => (asked.current++, acme), switch: () => {} },
      installs: { store: { ...store, list: (tenant) => (asked.installed++, store.list(tenant)) } },
    })
    const shell = (
      panel.Layout({ children: null }) as ReactElement<Record<'nav' | 'crumbs' | 'brand' | 'user', ReactElement>>
    ).props

    await visit(async () => {
      await panel.middleware({ resource: 'categories' })
      await Promise.all([resolved(shell.brand), resolved(shell.nav), resolved(shell.crumbs), resolved(shell.user)])
    })

    // tenants() is also the switcher's list, asked for once more by the part
    // that draws it. The one resource is asked about once: may they see it.
    expect(asked).toEqual({ authorize: 1, about: 1, current: 1, tenants: 2, installed: 1 })
  })
})

describe('a blueprint drawn in a page', () => {
  const BlueprintForm = (_props: BlueprintFormProps) => null

  test('an edit that chooses no new file leaves the stored one alone', async () => {
    const saved: unknown[] = []
    const { storage } = bucket()

    defineBlueprint({
      name: 'h-profile',
      theme: { BlueprintForm },
      honeypot: false,
      form: z.object({ name: z.string(), avatar: z.string().nullable().optional() }),
      fields: { avatar: { type: 'image', storage } },
      update: (values, key) => void saved.push([key, values]),
    })

    // What the file control posts when nothing new is chosen: an empty file, and the value it held.
    await submitForm(
      'h-profile',
      '7',
      form([
        ['name', 'Ada'],
        ['avatar', new File([], '')],
        ['avatar', 'https://cdn.test/existing.png'],
      ]),
    )
    // Emptied on purpose still saves null.
    await submitForm(
      'h-profile',
      '7',
      form([
        ['name', 'Ada'],
        ['avatar', new File([], '')],
        ['avatar', ''],
      ]),
    )

    expect(saved).toEqual([
      ['7', { name: 'Ada' }],
      ['7', { name: 'Ada', avatar: null }],
    ])
  })

  test("its saves are told the tenant a panel's visitor is working in, and null from a page", async () => {
    const told: [string, SourceContext][] = []
    const note = defineBlueprint({
      name: 'h-note',
      theme: { BlueprintForm },
      honeypot: false,
      form: z.object({ name: z.string() }),
      handle: (_values, context) => void told.push(['create', context]),
      update: (_values, _key, context) => void told.push(['update', context]),
    })
    const notes = defineResource<Row>()({
      name: 'notes',
      key: 'id',
      title: 'name',
      source: memorySource<Row, never>([{ id: 1, name: 'one' }], 'id', () => ({ id: 0, name: '' })),
      table: (col) => [col.text('name')],
      form: note,
    })

    definePanel({
      theme,
      path: '/h-ctx',
      resources: [notes],
      tenancy: { tenants: () => [acme], current: () => acme, switch: () => {} },
    })

    await settle(saveRecord('/h-ctx', 'notes', null, form([['name', 'two']])))
    await settle(saveRecord('/h-ctx', 'notes', '1', form([['name', 'uno']])))
    await submitForm('h-note', null, form([['name', 'three']]))

    expect(told).toEqual([
      ['create', { tenant: acme, timeZone: 'UTC' }],
      ['update', { tenant: acme, timeZone: 'UTC' }],
      ['create', { tenant: null }],
    ])
  })
})

describe('a save that does not happen leaves no file behind', () => {
  const schema = z.object({ name: z.string(), categoryId: z.number().int(), manual: z.url() })
  const docs = (name: string, storage: Storage, create: () => Promise<Row>) =>
    defineResource<Row>()({
      name,
      key: 'id',
      title: 'name',
      source: {
        ...memorySource<Row, z.infer<typeof schema>>([], 'id', (id, values) => ({ id, name: values.name })),
        create,
      },
      table: (col) => [col.text('name')],
      form: schema,
      fields: { categoryId: { relation: 'categories' }, manual: { type: 'file', storage, accept: '.pdf' } },
    })
  const sent = (category: string) =>
    form([
      ['name', 'Lamp'],
      ['categoryId', category],
      ['manual', file('%PDF-1.7', 'manual.pdf', 'application/pdf')],
    ])

  test("a relation that is not the visitor's is refused before the file is stored", async () => {
    const { kept, storage } = bucket(false)

    definePanel({
      theme,
      path: '/h-rel',
      resources: [categories(), docs('docs', storage, async () => ({ id: 1, name: 'Lamp' }))],
    })

    expect(await refusal(saveRecord('/h-rel', 'docs', null, sent('999')))).toEqual({
      categoryId: ['Choose one of the listed categories.'],
    })
    expect(kept).toEqual([])
  })

  test('a source that throws, or refuses a field, has its file taken back', async () => {
    const { kept, storage } = bucket()

    definePanel({
      theme,
      path: '/h-thrown',
      resources: [
        categories(),
        docs('down', storage, async () => {
          throw new Error('db down')
        }),
        docs('taken', storage, async () => fieldErrors({ name: ['Taken.'] })),
        docs('fine', storage, async () => ({ id: 1, name: 'Lamp' })),
      ],
    })

    // What failed is the server log's; the editor is told it did not save.
    await expect(saveRecord('/h-thrown', 'down', null, sent('1'))).rejects.toThrow('Something went wrong.')
    expect(await refusal(saveRecord('/h-thrown', 'taken', null, sent('1')))).toEqual({ name: ['Taken.'] })
    expect(kept).toEqual([])

    await settle(saveRecord('/h-thrown', 'fine', null, sent('1')))
    expect(kept).toEqual(['https://cdn.test/manual.pdf'])
  })

  test('so has a file stored before storage failed on the next, or answered what the schema refuses', async () => {
    const { kept, storage } = bucket()
    const failing: Storage = {
      put: async () => {
        throw new Error('bucket full')
      },
    }
    const two = z.object({ a: z.url(), b: z.url() })

    await expect(
      parse(
        { schema: two, fields: fieldsOf(two, { a: { type: 'file', storage }, b: { type: 'file', storage: failing } }) },
        form([
          ['a', file('x', 'a.txt', '')],
          ['b', file('x', 'b.txt', '')],
        ]),
      ),
    ).rejects.toThrow('bucket full')
    expect(kept).toEqual([])

    const short = z.object({ a: z.string().max(5) })
    const parsed = await parse(
      { schema: short, fields: fieldsOf(short, { a: { type: 'file', storage } }) },
      form([['a', file('x', 'a.txt', '')]]),
    )

    expect(parsed.ok).toBe(false)
    expect(kept).toEqual([])
  })
})

describe('a date and time field', () => {
  const schema = z.object({ at: z.iso.datetime(), on: z.iso.date() })
  const fields = fieldsOf(schema)

  test('is its own control, and what that control sends is saved as the instant the schema wants', async () => {
    expect(fields.map((field) => field.type)).toEqual(['datetime', 'date'])
    expect(
      await parse(
        { schema, fields },
        form([
          ['at', '2026-11-30T10:30'],
          ['on', '2026-11-30'],
        ]),
      ),
    ).toEqual({
      ok: true,
      values: { at: '2026-11-30T10:30:00Z', on: '2026-11-30' },
    })
    expect(
      valuesFrom(
        { fields },
        form([
          ['at', '2026-11-30T10:30:15'],
          ['on', '2026-11-30'],
        ]),
      ).at,
    ).toBe('2026-11-30T10:30:15Z')
    // Already an instant, or not a time at all: the schema's to judge.
    expect(valuesFrom({ fields }, form([['at', '2026-11-30T10:30:00+02:00']])).at).toBe('2026-11-30T10:30:00+02:00')
    expect(valuesFrom({ fields }, form([['at', 'tomorrow']])).at).toBe('tomorrow')
  })

  test('shows what was saved, in UTC, whatever it was saved as', () => {
    expect(localOf('2026-11-30T10:30:00Z')).toBe('2026-11-30T10:30')
    expect(localOf('2026-11-30T12:30:00+02:00')).toBe('2026-11-30T10:30')
    expect(localOf(new Date('2026-11-30T10:30:00Z'))).toBe('2026-11-30T10:30')
    expect(localOf('2026-11-30T10:30:00')).toBe('2026-11-30T10:30')
    expect(localOf(null)).toBe('')
    expect(dayOf(new Date('2026-11-30T10:30:00Z'))).toBe('2026-11-30')
    expect(dayOf('2026-11-30T10:30:00Z')).toBe('2026-11-30')
  })
})

describe('a relation field inside a block', () => {
  const author = () =>
    defineBlock({
      name: 'quote',
      form: z.object({ text: z.string(), categoryId: z.number().int() }),
      fields: { categoryId: { relation: 'categories' } },
      render: () => null,
    })
  const schema = z.object({ name: z.string(), body: z.array(z.any()) })
  const posts = (block: ReturnType<typeof author>) =>
    defineResource<Row>()({
      name: 'posts',
      key: 'id',
      title: 'name',
      source: memorySource<Row, z.infer<typeof schema>>([], 'id', (id, values) => ({ id, name: values.name })),
      table: (col) => [col.text('name')],
      form: schema,
      fields: { body: { blocks: [block] } },
    })
  const sent = (category: string) =>
    form([
      ['name', 'Post'],
      ['body.0.$type', 'quote'],
      ['body.0.text', 'Hello'],
      ['body.0.categoryId', category],
    ])

  test('must name a resource of the panel, as one at the top must', () => {
    expect(posts(author()).relations).toEqual(['categories'])
    expect(() => definePanel({ theme, path: '/h-block-0', resources: [posts(author())] })).toThrow(
      'posts relates to categories, which is not a resource of this panel',
    )
  })

  test('is given its choices, and takes only an id the visitor could have picked', async () => {
    const resource = posts(author())
    const drawn: Field[][] = []
    const panel = definePanel({
      theme: { ...theme, Form: (props) => (drawn.push(props.fields), null) },
      path: '/h-block',
      resources: [categories(), resource],
    })
    await withRequest(new Request('http://panel.test/h-block/posts/new'), () =>
      withCache(() =>
        draw(
          panel.Create({
            params: Promise.resolve({ resource: 'posts' }),
            searchParams: Promise.resolve(undefined as never),
          }),
        ),
      ),
    )

    expect(
      drawn[0]!.find((field) => field.name === 'body')!.blocks![0]!.fields.find((field) => field.name === 'categoryId')!
        .options,
    ).toEqual([{ value: '1', label: 'Lighting' }])

    expect(await refusal(saveRecord('/h-block', 'posts', null, sent('999')))).toEqual({
      'body.0.categoryId': ['Choose one of the listed categories.'],
    })
    await settle(saveRecord('/h-block', 'posts', null, sent('1')))
    expect(
      (
        await resource.source.list(
          { dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] },
          { tenant: null },
        )
      ).rows,
    ).toHaveLength(1)
  })
})

describe('a save with relations', () => {
  test('asks what is installed once, however many relations it checks', async () => {
    let listed = 0
    const store = memoryInstallations('h-save')
    const schema = z.object({ name: z.string(), a: z.number().int(), b: z.number().int() })
    const things = defineResource<Row>()({
      name: 'things',
      key: 'id',
      title: 'name',
      source: memorySource<Row, z.infer<typeof schema>>([], 'id', (id, values) => ({ id, name: values.name })),
      table: (col) => [col.text('name')],
      form: schema,
      fields: { a: { relation: 'categories' }, b: { relation: 'categories' } },
    })

    definePanel({
      theme,
      path: '/h-save',
      resources: [categories(), things],
      installs: { store: { ...store, list: (tenant) => (listed++, store.list(tenant)) } },
    })
    await settle(
      saveRecord(
        '/h-save',
        'things',
        null,
        form([
          ['name', 'x'],
          ['a', '1'],
          ['b', '1'],
        ]),
      ),
    )

    // Once to find the resource and its relations, once to find who is told.
    expect(listed).toBe(2)
  })
})

describe('a bulk action', () => {
  test("takes a table's worth of rows, and refuses a list no table could have sent", async () => {
    const found: string[] = []
    const source = memorySource<Row, { name: string }>([{ id: 1, name: 'one' }], 'id', (id, values) => ({
      id,
      ...values,
    }))
    const things = defineResource<Row>()({
      name: 'things',
      key: 'id',
      title: 'name',
      source: { ...source, find: (id, context) => (found.push(id), source.find(id, context)) },
      table: (col) => [col.text('name')],
      form: z.object({ name: z.string() }),
    })

    definePanel({ theme, path: '/h-bulk', resources: [things] })

    await expect(
      bulkRecords(
        '/h-bulk',
        'things',
        'delete',
        Array.from({ length: BULK_LIMIT + 1 }, (_, index) => String(index + 2)),
      ),
    ).rejects.toThrow(`takes ${BULK_LIMIT} rows at a time`)
    expect(found).toEqual([])
    expect(await source.find('1', { tenant: null })).not.toBeNull()

    await settle(bulkRecords('/h-bulk', 'things', 'delete', ['1']))
    expect(await source.find('1', { tenant: null })).toBeNull()
  })

  test('takes as many as the resource says, and still no more', async () => {
    const found: string[] = []
    const source = memorySource<Row, { name: string }>([{ id: 1, name: 'one' }], 'id', (id, values) => ({
      id,
      ...values,
    }))
    const many = defineResource<Row>()({
      name: 'many',
      key: 'id',
      title: 'name',
      source: { ...source, find: (id, context) => (found.push(id), source.find(id, context)) },
      table: (col) => [col.text('name')],
      form: z.object({ name: z.string() }),
      bulkLimit: 5000,
    })

    definePanel({ theme, path: '/h-bulk-many', resources: [many] })

    await settle(
      bulkRecords(
        '/h-bulk-many',
        'many',
        'delete',
        Array.from({ length: 4000 }, (_, index) => String(index + 1)),
      ),
    )
    expect(found).toHaveLength(4000)
    expect(await source.find('1', { tenant: null })).toBeNull()

    found.length = 0
    await expect(
      bulkRecords(
        '/h-bulk-many',
        'many',
        'delete',
        Array.from({ length: 5001 }, (_, index) => String(index + 2)),
      ),
    ).rejects.toThrow('takes 5000 rows at a time')
    expect(found).toEqual([])
  })

  test('a bulkLimit that is not a whole number of rows is refused where it is written', () => {
    const define = (bulkLimit: number) =>
      defineResource<Row>()({
        name: 'odd',
        key: 'id',
        title: 'name',
        source: memorySource<Row, { name: string }>([], 'id', (id, values) => ({ id, ...values })),
        table: (col) => [col.text('name')],
        form: z.object({ name: z.string() }),
        bulkLimit,
      })

    for (const bad of [0, -1, 2.5, Number.NaN]) expect(() => define(bad)).toThrow('bulkLimit is a whole number')
    expect(define(1).bulkLimit).toBe(1)
  })
})

describe('small things', () => {
  test('a number field takes a decimal number, and leaves anything else for the schema to refuse', () => {
    const fields: Field[] = [{ name: 'n', label: 'N', type: 'number', required: true }]
    const read = (value: string) => valuesFrom({ fields }, form([['n', value]])).n

    expect([read('12'), read(' 12.5 '), read('-3'), read('1e3'), read('.5')]).toEqual([12, 12.5, -3, 1000, 0.5])
    expect([read('0x1A'), read('0b11'), read('0o17'), read('Infinity'), read('twelve')]).toEqual([
      '0x1A',
      '0b11',
      '0o17',
      'Infinity',
      'twelve',
    ])
  })

  test('memorySource never hands out an id a row already has', async () => {
    const source = memorySource<Row, { name: string }>(
      [
        { id: 1, name: 'one' },
        { id: 5, name: 'five' },
      ],
      'id',
      (id, values) => ({ id, ...values }),
    )
    const none = { tenant: null }

    await source.delete('1', none)

    const made = [await source.create({ name: 'a' }, none), await source.create({ name: 'b' }, none)]

    expect(made.map((row) => row.id)).toEqual([6, 7])
    expect((await source.find('5', none))?.name).toBe('five')
  })

  test("a manifest's digest is of what it says, not of the order its keys came in", async () => {
    const manifest: PluginManifest = {
      name: 'reviews',
      label: 'Reviews',
      endpoint: 'https://plugin.test/rpc',
      scopes: ['read:products'],
      resources: [
        {
          name: 'reviews',
          key: 'id',
          title: 'author',
          columns: [{ key: 'author', sortable: true }],
          form: { type: 'object', properties: { author: { type: 'string' } } },
        },
      ],
    }
    const reordered = {
      resources: [
        {
          form: { properties: { author: { type: 'string' } }, type: 'object' },
          columns: [{ sortable: true, key: 'author' }],
          title: 'author',
          key: 'id',
          name: 'reviews',
        },
      ],
      scopes: ['read:products'],
      endpoint: 'https://plugin.test/rpc',
      label: 'Reviews',
      name: 'reviews',
    } as PluginManifest

    expect(await digestOf(reordered)).toBe(await digestOf(manifest))
    expect(await digestOf({ ...manifest, scopes: ['read:products', 'read:orders'] })).not.toBe(await digestOf(manifest))
    expect(await digestOf({ ...manifest, scopes: [] })).not.toBe(
      await digestOf({ ...manifest, scopes: [], events: [] }),
    )
  })
})

describe('a write-only field on an edit', () => {
  const schema = z.object({ name: z.string(), password: z.string().min(8).meta({ writeOnly: true }) })
  const target = { schema, fields: fieldsOf(schema) }
  const record = { id: '1', name: 'Ada', password: '$2y$10$storedhashstoredhash' }

  test('is not sent to the form, and is not required there', () => {
    expect(valuesFor(target.fields, record)).toEqual({ name: 'Ada' })
    expect(editable(target.fields).find((field) => field.name === 'password')?.required).toBe(false)
    expect(target.fields.find((field) => field.name === 'password')?.required).toBe(true)
  })

  test('left empty keeps what is stored: the save is not given it, though the schema requires it', async () => {
    const parsed = await parse(
      target,
      form([
        ['name', 'Grace'],
        ['password', ''],
      ]),
      { current: record },
    )

    expect<unknown>(parsed).toEqual({ ok: true, values: { name: 'Grace' } })
  })

  test('filled in replaces it, and is checked', async () => {
    expect(
      await parse(
        target,
        form([
          ['name', 'Ada'],
          ['password', 'new-password'],
        ]),
        { current: record },
      ),
    ).toEqual({ ok: true, values: { name: 'Ada', password: 'new-password' } })
    expect(
      (
        await parse(
          target,
          form([
            ['name', 'Ada'],
            ['password', 'short'],
          ]),
          { current: record },
        )
      ).ok,
    ).toBe(false)
  })

  test('left empty on a new record is still refused', async () => {
    expect(
      (
        await parse(
          target,
          form([
            ['name', 'Ada'],
            ['password', ''],
          ]),
          { current: null },
        )
      ).ok,
    ).toBe(false)
  })

  test('left empty where nobody can say what the record had is left out for the schema to judge', async () => {
    const loose = z.object({ name: z.string(), password: z.string().min(8).optional().meta({ writeOnly: true }) })

    expect(
      await parse(
        { schema: loose, fields: fieldsOf(loose) },
        form([
          ['name', 'Ada'],
          ['password', ''],
        ]),
      ),
    ).toEqual({ ok: true, values: { name: 'Ada' } })
    expect(
      (
        await parse(
          target,
          form([
            ['name', 'Ada'],
            ['password', ''],
          ]),
        )
      ).ok,
    ).toBe(false)
  })
})

describe('a save that was written, and then failed', () => {
  const schema = z.object({ name: z.string(), manual: z.url() })
  const sent = () =>
    form([
      ['name', 'Lamp'],
      ['manual', file('%PDF-1.7', 'manual.pdf', 'application/pdf')],
    ])
  const docs = (storage: Storage, write: () => Promise<Row>) =>
    defineResource<Row>()({
      name: 'docs',
      key: 'id',
      title: 'name',
      source: {
        ...memorySource<Row, z.infer<typeof schema>>([{ id: 1, name: 'Lamp' }], 'id', (id, values) => ({
          id,
          name: values.name,
        })),
        create: write,
        update: write,
      },
      table: (col) => [col.text('name')],
      form: schema,
      fields: { manual: { type: 'file', storage, accept: '.pdf' } },
    })

  test('keeps its files, is told to the plugins when the record is known, and reaches the editor', async () => {
    const { kept, storage } = bucket()
    const seen: RecordChange[] = []

    definePanel({
      theme,
      path: '/h-written',
      resources: [
        docs(storage, async () => {
          throw new WrittenError('saved, and the answer was empty')
        }),
      ],
      plugins: [definePlugin({ name: 'log', onChange: (change) => void seen.push(change) })],
    })

    // Said to the editor as saved, so they do not save it twice.
    await expect(saveRecord('/h-written', 'docs', '1', sent())).rejects.toThrow('Saved, but something failed after it')
    expect(kept).toEqual(['https://cdn.test/manual.pdf'])
    expect(seen.map((change) => [change.id, change.change])).toEqual([['1', 'updated']])

    // A new record's id is not known, so nobody is told; its file still stays.
    await expect(saveRecord('/h-written', 'docs', null, sent())).rejects.toThrow('Saved, but something failed after it')
    expect(kept).toHaveLength(2)
    expect(seen).toHaveLength(1)
  })
})

describe('a write-only field inside a block', () => {
  const login = defineBlock({
    name: 'login',
    form: z.object({ label: z.string(), token: z.string().min(1) }),
    fields: { token: { writeOnly: true } },
    render: () => null,
  })
  const note = defineBlock({
    name: 'note',
    form: z.object({ label: z.string(), token: z.string().optional() }),
    render: () => null,
  })
  const schema = z.object({ name: z.string(), body: z.array(z.any()) })
  const fields = fieldsOf(schema, { body: { blocks: [login, note] } })
  const record = {
    id: '1',
    name: 'Ada',
    body: [
      { type: 'note', data: { label: 'Hi' } },
      { type: 'login', data: { label: 'API', token: 'sk-live-1' } },
    ],
  }

  test('is not sent to the edit form, and each block says where it stood', () => {
    expect(valuesFor(fields, record, true)).toEqual({
      name: 'Ada',
      body: [
        { type: 'note', data: { label: 'Hi' }, from: 0 },
        { type: 'login', data: { label: 'API' }, from: 1 },
      ],
    })
    expect(JSON.stringify(valuesFor(fields, record, true))).not.toContain('sk-live-1')
    expect(editable(fields)[1]!.blocks![0]!.fields.find((field) => field.name === 'token')?.required).toBe(false)
  })

  test('left empty keeps what that block had, wherever it was moved to', async () => {
    // Moved to the top, its token empty: the stored one is written back, and `from` is not saved.
    const moved = form([
      ['name', 'Ada'],
      ['body.0.$type', 'login'],
      ['body.0.label', 'API'],
      ['body.0.token', ''],
      ['body.0.$from', '1'],
      ['body.1.$type', 'note'],
      ['body.1.label', 'Hi'],
      ['body.1.$from', '0'],
    ])

    expect(await parse({ schema, fields }, moved, { current: record })).toEqual({
      ok: true,
      values: {
        name: 'Ada',
        body: [
          { type: 'login', data: { label: 'API', token: 'sk-live-1' } },
          { type: 'note', data: { label: 'Hi' } },
        ],
      },
    })
  })

  test('is not taken from a block of another kind, or by a new block, and a typed one replaces it', async () => {
    // Pointing at the note: a different kind, so there is nothing to keep, and the schema refuses.
    const elsewhere = form([
      ['name', 'Ada'],
      ['body.0.$type', 'login'],
      ['body.0.label', 'API'],
      ['body.0.token', ''],
      ['body.0.$from', '0'],
    ])
    const fresh = form([
      ['name', 'Ada'],
      ['body.0.$type', 'login'],
      ['body.0.label', 'API'],
      ['body.0.token', ''],
    ])
    const typed = form([
      ['name', 'Ada'],
      ['body.0.$type', 'login'],
      ['body.0.label', 'API'],
      ['body.0.token', 'sk-live-2'],
      ['body.0.$from', '1'],
    ])

    expect((await parse({ schema, fields }, elsewhere, { current: record })).ok).toBe(false)
    expect((await parse({ schema, fields }, fresh, { current: record })).ok).toBe(false)
    expect(await parse({ schema, fields }, typed, { current: record })).toEqual({
      ok: true,
      values: { name: 'Ada', body: [{ type: 'login', data: { label: 'API', token: 'sk-live-2' } }] },
    })
  })

  test('round trips through the panel: the edit page sends no token, the save keeps it', async () => {
    const saved: unknown[] = []
    const users = defineResource<{ id: string; name: string; body: unknown }>()({
      name: 'users',
      key: 'id',
      title: 'name',
      source: {
        ...memorySource<{ id: string; name: string; body: unknown }, never>([record], 'id', () => record),
        update: async (_id, values) => (saved.push(values), record),
      },
      table: (col) => [col.text('name')],
      form: schema,
      fields: { body: { blocks: [login, note] } },
    })
    const drawn: FormProps[] = []
    const panel = definePanel({
      theme: { ...theme, Form: (props) => (drawn.push(props), null) },
      path: '/h-wo-block',
      resources: [users],
    })
    await withRequest(new Request('http://panel.test/h-wo-block/users/1/edit'), () =>
      withCache(() =>
        draw(
          panel.Edit({
            params: Promise.resolve({ resource: 'users', id: '1' }),
            searchParams: Promise.resolve(undefined as never),
          }),
        ),
      ),
    )

    expect(JSON.stringify(drawn[0]!.values)).not.toContain('sk-live-1')

    await settle(
      saveRecord(
        '/h-wo-block',
        'users',
        '1',
        form([
          ['name', 'Ada'],
          ['body.0.$type', 'login'],
          ['body.0.label', 'API'],
          ['body.0.token', ''],
          ['body.0.$from', '1'],
        ]),
      ),
    )

    expect(saved).toEqual([{ name: 'Ada', body: [{ type: 'login', data: { label: 'API', token: 'sk-live-1' } }] }])
  })
})

describe('a money or date column', () => {
  test("is written in the column's locale and currency, else the resource's locale, else en and USD", () => {
    const things = defineResource<{ id: number; price: number; cost: number; at: string }>()({
      name: 'things',
      key: 'id',
      title: 'id',
      locale: 'de-DE',
      source: memorySource([], 'id', (id) => ({ id, price: 0, cost: 0, at: '' })),
      table: (col) => [
        col.money('price').currency('EUR'),
        col.money('cost').locale('en-GB').currency('GBP'),
        col.date('at'),
      ],
      form: z.object({}),
    })

    expect(things.locale).toBe('de-DE')
    expect(things.columns.map((column) => column.format)).toEqual(['money', 'money', 'date'])
    expect(things.columns.map(({ locale, currency }) => [locale, currency])).toEqual([
      ['de-DE', 'EUR'],
      ['en-GB', 'GBP'],
      ['de-DE', undefined],
    ])
  })
})

describe("the shadcn theme's cells", () => {
  test('write money and dates in the locale and currency they are given, en and USD when not', async () => {
    const { Cell } = await import('../src/shadcn/pages')
    const { english: messages } = await import('../src/admin/messages')
    const text = (element: unknown) => {
      const props = (element as ReactElement<{ children: unknown }>).props

      return String(props.children).replace(/\s/g, ' ')
    }

    expect(text(Cell({ format: 'money', value: 1234.5, messages }))).toBe('$1,234.50')
    expect(text(Cell({ format: 'money', value: 1234.5, locale: 'de-DE', currency: 'EUR', messages }))).toBe(
      '1.234,50 €',
    )
    expect(text(Cell({ format: 'date', value: '2026-11-30T10:30:00Z', messages }))).toBe('Nov 30, 2026')
    expect(text(Cell({ format: 'date', value: '2026-11-30T10:30:00Z', locale: 'de-DE', messages }))).toBe('30.11.2026')
  })
})

describe('the README', () => {
  test('gives every DataSource call its context, as the type does', async () => {
    const readme = await Bun.file(new URL('../README.md', import.meta.url)).text()
    const block = readme.slice(readme.indexOf('interface DataSource<Row, Values>'))
    const calls = block
      .slice(0, block.indexOf('\n}'))
      .split('\n')
      .filter((line) => /^\s+\w+\??\(/.test(line))

    expect(calls.map((line) => line.trim().split('(')[0])).toEqual([
      'list',
      'find',
      'create',
      'update',
      'delete',
      'findMany?',
      'count?',
    ])
    for (const line of calls) expect(line).toContain('context: SourceContext')
  })
})
