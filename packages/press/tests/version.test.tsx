// `version`: a save of a record that changed since its form was opened is
// refused, and saves over it only when told to.

import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { isRedirectSignal } from '@rsc-kit/core/redirect'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { withRevalidation } from '@rsc-kit/core/revalidate'
import * as admin from '../src/admin/actions'
import { definePanel } from '../src/admin/panel'
import type { FormProps } from '../src/admin/theme'
import { defineResource, defineSettings, fieldsOf, RecordChangedError } from '../src/resource'
import type { Resource } from '../src/resource'
import { draw } from './draw'
import { theme } from './theme'

type Note = { id: number; title: string; updatedAt: Date | number | string | null }
type Answer = {
  serverError?: string
  validationErrors?: Record<string, string[]>
  refusal?: { changed?: { version: string } }
}

const form = z.object({ title: z.string().min(2) })
const opened = new Date('2026-01-01T10:00:00.000Z')
const later = new Date('2026-01-01T10:05:00.000Z')
const latest = new Date('2026-01-01T10:09:00.000Z')

let count = 0

function notes(extra: Record<string, unknown> = {}, updatedAt: unknown = opened) {
  const path = `/version${++count}`
  const row = { id: 1, title: 'First', updatedAt } as Note
  const wrote: unknown[] = []
  const drawn: FormProps[] = []
  const resource = defineResource<Note>()({
    name: 'notes',
    key: 'id',
    title: 'title',
    version: 'updatedAt',
    source: {
      list: async () => ({ rows: [row], total: 1 }),
      find: async (id) => (id === '1' ? { ...row } : null),
      create: async (values) => (wrote.push(values), { ...row, ...values, id: 2 }),
      update: async (_, values) => {
        wrote.push(values)

        return Object.assign(row, values)
      },
      delete: async () => {},
    },
    table: (col) => [col.text('title')],
    form,
    ...extra,
  } as never)

  return { ...panelOf(path, resource, drawn), row, wrote }
}

function panelOf(path: string, resource: Resource, drawn: FormProps[]) {
  const panel = definePanel({
    theme: { ...theme, Form: (props: FormProps) => (drawn.push(props), null) },
    path,
    resources: [resource],
  })

  return { path, panel, drawn }
}

const posted = (values: Record<string, string>) => {
  const body = new FormData()

  for (const [name, value] of Object.entries(values)) body.set(name, value)

  return body
}

/** What an action answered, or that it went to the list. */
const asked = (run: () => Promise<unknown>) =>
  withRequest(new Request('http://panel.test/x', { method: 'POST' }), () =>
    withRevalidation(() =>
      withResponseDraft(() =>
        withCache(run).then(
          (answer) => answer as Answer,
          (error) => (isRedirectSignal(error) ? 'saved' : Promise.reject(error)),
        ),
      ),
    ),
  )

const save = (path: string, id: string | null, version: string | null, values: Record<string, string>) =>
  asked(() => admin.saveRecord(path, 'notes', id, version, posted(values)))

const editPage = ({ path, panel }: ReturnType<typeof panelOf>, resource = 'notes', id = '1') =>
  withResponseDraft(() =>
    withRequest(new Request(`http://panel.test${path}/${resource}/${id}`), () =>
      withCache(() => draw(panel.Edit({ params: Promise.resolve({ resource, id }) } as never))),
    ),
  )

describe('a save of a record with a version', () => {
  test('goes through while nobody else saved it', async () => {
    const { path, wrote } = notes()

    expect(await save(path, '1', opened.toISOString(), { title: 'Mine' })).toBe('saved')
    expect(wrote).toEqual([{ title: 'Mine' }])
  })

  test('is refused once somebody has, with the version it is at now and nothing written', async () => {
    const { path, row, wrote } = notes()

    Object.assign(row, { title: 'Theirs', updatedAt: later })

    expect(await save(path, '1', opened.toISOString(), { title: 'Mine' })).toMatchObject({
      serverError: expect.stringContaining('Someone changed this since you opened it'),
      refusal: { changed: { version: later.toISOString() } },
    })
    expect(wrote).toEqual([])
    expect(row.title).toBe('Theirs')
  })

  test('is saved over it when told to, and never over a change after that', async () => {
    const { path, row, wrote } = notes()
    const over = { title: 'Mine', 'press-save-over': later.toISOString() }

    row.updatedAt = latest
    expect(await save(path, '1', opened.toISOString(), over)).toMatchObject({
      refusal: { changed: { version: latest.toISOString() } },
    })
    expect(wrote).toEqual([])

    row.updatedAt = later
    expect(await save(path, '1', opened.toISOString(), over)).toBe('saved')
    // The word to save over is press's own, and never the source's.
    expect(wrote).toEqual([{ title: 'Mine' }])
  })

  test('that says no version is refused: a page from before the resource had one', async () => {
    const { path, wrote } = notes()

    expect(await save(path, '1', null, { title: 'Mine' })).toMatchObject({ refusal: { changed: {} } })
    expect(wrote).toEqual([])
  })

  test('is refused when it changes while the save is being checked', async () => {
    let finds = 0
    const wrote: unknown[] = []
    const { path } = notes({
      source: {
        list: async () => ({ rows: [], total: 0 }),
        find: async () => ({ id: 1, title: 'First', updatedAt: ++finds === 1 ? opened : later }),
        create: async () => ({}),
        update: async (_: string, values: unknown) => (wrote.push(values), {}),
        delete: async () => {},
      },
    })

    expect(await save(path, '1', opened.toISOString(), { title: 'Mine' })).toMatchObject({
      refusal: { changed: { version: later.toISOString() } },
    })
    expect(wrote).toEqual([])
  })

  test('takes back the files stored for it when it is refused late', async () => {
    const kept = new Set<string>()
    let finds = 0
    const storage = {
      put: async (file: File) => (kept.add(file.name), file.name),
      url: (at: string) => at,
      remove: async (at: string) => void kept.delete(at),
    }
    const { path } = notes({
      form: z.object({ title: z.string(), photo: z.string().optional() }),
      fields: { photo: { type: 'image', storage } },
      source: {
        list: async () => ({ rows: [], total: 0 }),
        find: async () => ({ id: 1, title: 'First', photo: null, updatedAt: ++finds === 1 ? opened : later }),
        create: async () => ({}),
        update: async () => ({}),
        delete: async () => {},
      },
    })
    const body = posted({ title: 'Mine' })
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    const put = spyOn(storage, 'put')

    body.set('photo', new File([png], 'a.png', { type: 'image/png' }))

    expect(await asked(() => admin.saveRecord(path, 'notes', '1', opened.toISOString(), body))).toMatchObject({
      refusal: { changed: {} },
    })
    expect(put).toHaveBeenCalledTimes(1)
    expect([...kept]).toEqual([])
  })

  /** A source that writes only where the version is still the one it is handed; `before` runs as the write begins. */
  const guarded = (find: () => Date, before: () => void = () => {}) => {
    const told: { version?: unknown }[] = []
    const { path } = notes({
      source: {
        list: async () => ({ rows: [], total: 0 }),
        find: async () => ({ id: 1, title: 'First', updatedAt: find() }),
        create: async (_: unknown, context: object) => (told.push(context), {}),
        update: async (_: string, __: unknown, context: { version?: unknown }) => {
          told.push(context)
          before()
          if (find() !== context.version) throw new RecordChangedError()

          return {}
        },
        delete: async () => {},
      },
    })

    return { path, told }
  }

  test('hands update the version as find answered it, and a create none', async () => {
    const { path, told } = guarded(() => opened)

    expect(await save(path, '1', opened.toISOString(), { title: 'Mine' })).toBe('saved')
    expect(told[0]!.version).toBe(opened)
    expect(await save(path, null, null, { title: 'Mine' })).toBe('saved')
    expect('version' in told[1]!).toBe(false)
  })

  test('is refused as changed when the write itself finds it so', async () => {
    let now = opened
    const { path } = guarded(
      () => now,
      () => (now = later),
    )

    expect(await save(path, '1', opened.toISOString(), { title: 'Mine' })).toMatchObject({
      refusal: { changed: { version: later.toISOString() } },
    })
    // Told of it, they save over it: the write is handed the newer one.
    expect(await save(path, '1', opened.toISOString(), { title: 'Mine', 'press-save-over': later.toISOString() })).toBe(
      'saved',
    )
  })

  test('says so when an update never matches: a column more exact than a Date', async () => {
    const said = spyOn(console, 'error').mockImplementation(() => {})
    const { path } = guarded(() => new Date(opened))

    expect(await save(path, '1', opened.toISOString(), { title: 'Mine' })).toMatchObject({
      serverError: expect.stringContaining('a Date holds only milliseconds'),
    })
    said.mockRestore()
  })

  test('counts by a number or a text as well, and by null until it was first saved', async () => {
    for (const [version, text] of [
      [7, '7'],
      ['v7', 'v7'],
      [null, ''],
    ] as const) {
      const { path } = notes({}, version)

      expect(await save(path, '1', text, { title: 'Mine' })).toBe('saved')
      expect(await save(path, '1', 'other', { title: 'Mine' })).toMatchObject({
        refusal: { changed: { version: text } },
      })
    }
  })

  test('is a new record without one, and is not asked where a resource has none', async () => {
    const versioned = notes()
    const plain = notes({ version: undefined })

    expect(await save(versioned.path, null, null, { title: 'New' })).toBe('saved')
    plain.row.updatedAt = later
    expect(await save(plain.path, '1', null, { title: 'Mine' })).toBe('saved')
  })
})

describe('the edit page', () => {
  test('binds the save to the version its form was drawn from', async () => {
    const made = notes()

    await editPage(made)

    const { action, version } = made.drawn[0]!

    expect(version).toBe(opened.toISOString())
    made.row.updatedAt = later
    expect(await asked(() => action(posted({ title: 'Mine' })))).toMatchObject({ refusal: { changed: {} } })

    made.drawn.length = 0
    await editPage(made)
    expect(await asked(() => made.drawn[0]!.action(posted({ title: 'Mine' })))).toBe('saved')
  })

  test('hands a theme no version where the resource has none', async () => {
    const made = notes({ version: undefined })

    await editPage(made)
    expect('version' in made.drawn[0]!).toBe(false)
  })
})

describe('defining one', () => {
  test('names a column, on a resource that saves', () => {
    expect(() => notes({ version: '' })).toThrow('version names the column')
    expect(() => notes({ version: true })).toThrow('version names the column')
    expect(() => notes({ readOnly: true, form: undefined })).toThrow('has no version')
  })

  test('is not a secret, which the form would hold', () => {
    expect(() =>
      notes({
        version: 'token',
        form: z.object({ title: z.string(), token: z.string() }),
        fields: { token: { type: 'secret' } },
      }),
    ).toThrow('secret field')
  })

  test('is a column find answers, or every save would pass', async () => {
    const { path } = notes({ version: 'changedAt' })
    const said = spyOn(console, 'error').mockImplementation(() => {})

    expect(await save(path, '1', null, { title: 'Mine' })).toMatchObject({
      serverError: "[press] notes's version is changedAt, which its source's find did not answer",
    })
    said.mockRestore()
  })
})

test('settings take one, and start with none before anything was saved', async () => {
  const path = `/version${++count}`
  let stored: { footer: string; updatedAt?: Date } = { footer: 'Thanks' }
  const settings = defineSettings<{ footer: string; updatedAt?: Date }>()({
    name: 'footer',
    version: 'updatedAt',
    source: { find: () => stored, update: (values) => void (stored = { ...values, updatedAt: later }) },
    form: z.object({ footer: z.string() }),
  })

  panelOf(path, settings, [])

  const sent = (version: string) =>
    asked(() => admin.saveRecord(path, 'footer', 'settings', version, posted({ footer: 'Cheers' })))

  expect(await sent('')).toBe('saved')
  // Two people opened it empty: the second is told.
  expect(await sent('')).toMatchObject({ refusal: { changed: { version: later.toISOString() } } })
  expect(await sent(later.toISOString())).toBe('saved')
})

describe("the shadcn theme's form", () => {
  beforeAll(() => {
    GlobalRegistrator.register({ url: 'https://example.test/admin/notes/1' })
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  })

  afterAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
    await GlobalRegistrator.unregister()
  })

  const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)))
  const fields = fieldsOf(form, {})

  /** The form on a page whose server says a record is at `current.version`. */
  async function mounted(current: { version: string }) {
    const { createRoot } = await import('react-dom/client')
    const { ResourceForm } = await import('../src/shadcn/resource-form.js')
    const sent: { bound: string; title: unknown; over: unknown }[] = []
    const saveAt = (bound: string) => async (body: FormData) => {
      const over = body.get('press-save-over')

      sent.push({ bound, title: body.get('title'), over })

      return (over ?? bound) === current.version
        ? { data: null }
        : { serverError: 'Someone changed this.', refusal: { changed: { version: current.version } } }
    }
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const show = (version: string, title = 'First') =>
      act(async () =>
        root.render(
          <ResourceForm action={saveAt(version)} version={version} fields={fields} values={{ title }} submit="Save" />,
        ),
      )
    const input = () => host.querySelector<HTMLInputElement>('input[name=title]')!
    const press = async (label: string) => {
      const button = [...host.querySelectorAll('button')].find((each) => each.textContent === label)!

      await act(async () => button.click())
      await wait(50)
    }
    const type = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value)
        input().dispatchEvent(new Event('input', { bubbles: true }))
      })
    const done = async () => {
      await act(async () => root.unmount())
      host.remove()
    }

    return { host, sent, show, input, press, type, done }
  }

  test('keeps what was typed when refused, and saves it over the latest when told to', async () => {
    const current = { version: 'a' }
    const { host, sent, show, input, press, type, done } = await mounted(current)

    await show('a')
    // happy-dom's requestSubmit throws without a submitter, where a browser submits.
    host.querySelector('form')!.requestSubmit = function () {
      this.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    }
    await type('Mine')
    expect(host.textContent).not.toContain('Save mine anyway')

    current.version = 'b'
    await press('Save')

    expect(host.querySelector('[role=alert]')!.textContent).toBe('Someone changed this.')
    expect(input().value).toBe('Mine')

    const see = [...host.querySelectorAll('a')].find((link) => link.textContent === 'See the latest')!

    expect(see.target).toBe('_blank')
    expect(see.getAttribute('href')).toBe('')
    // Its classes are merged, or the button's own transparent border wins.
    expect(see.className).not.toContain('border-transparent')

    // Changed once more before they chose: told again, still theirs.
    current.version = 'c'
    await press('Save mine anyway')
    expect(input().value).toBe('Mine')
    expect(host.textContent).toContain('Save mine anyway')

    await press('Save mine anyway')

    expect(sent).toEqual([
      { bound: 'a', title: 'Mine', over: null },
      { bound: 'a', title: 'Mine', over: 'b' },
      { bound: 'a', title: 'Mine', over: 'c' },
    ])
    expect(host.textContent).not.toContain('Save mine anyway')
    await done()
  })

  test('saves as the record it was filled from when the page is drawn again under typed text', async () => {
    const current = { version: 'a' }
    const { sent, show, input, press, type, done } = await mounted(current)

    await show('a')
    await type('Mine')
    current.version = 'b'
    await show('b', 'Theirs')
    expect(input().value).toBe('Mine')
    await press('Save')

    expect(sent).toEqual([{ bound: 'a', title: 'Mine', over: null }])
    await done()
  })

  test('is drawn from the newer record while nothing is typed, though its fields are the same', async () => {
    const current = { version: 'b' }
    const { sent, show, press, done } = await mounted(current)

    await show('a')
    await show('b')
    await press('Save')

    expect(sent).toEqual([{ bound: 'b', title: 'First', over: null }])
    await done()
  })
})
