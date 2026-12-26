// A value read once: a new API key, a rolled secret. It is in the action's
// own answer and nowhere a page, a cookie or a plugin could read it later.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import * as acting from './acting'
import { english } from '../src/admin/messages'
import { definePanel } from '../src/admin/panel'
import { showOnce } from '../src/shown'
import { memorySource } from '../src/memory'
import { defineResource, fieldsOf } from '../src/resource'
import type { Columns, SourceContext } from '../src/resource'
import type { RecordChange } from '../src/plugin'
import { theme } from './theme'

const SECRET = 'sk_live_shown_once'

type Key = { id: number; name: string }

const form = z.object({ name: z.string().min(1) })

let panels = 0

function keys(extra: Record<string, unknown> = {}) {
  const path = `/so-${++panels}`
  const told: RecordChange[] = []
  const store = memorySource<Key, z.infer<typeof form>>([{ id: 1, name: 'First' }], 'id', (id, values) => ({
    id,
    ...values,
  }))
  const resource = defineResource<Key>()({
    name: 'keys',
    key: 'id',
    title: 'name',
    source: {
      ...store,
      create: async (values: z.infer<typeof form>, context: SourceContext) => ({
        ...(await store.create(values, context)),
        ...showOnce({ title: 'Your API key', values: { 'Secret key': SECRET } }),
      }),
    },
    table: (col: Columns<Key>) => [col.text('name')],
    form,
    quickCreate: true,
    rowActions: [
      { name: 'roll', label: 'Roll', done: 'rolled', run: () => showOnce({ values: { 'Secret key': SECRET } }) },
      { name: 'pause', label: 'Pause', run: () => 'Paused.' },
      {
        name: 'retire',
        label: 'Retire',
        input: z.object({ why: z.string() }),
        run: async (key: Key, context: SourceContext) => {
          await store.delete(String(key.id), context)

          return showOnce({ values: { Receipt: SECRET } })
        },
      },
    ],
    resourceActions: [{ name: 'signing', label: 'New signing secret', run: () => showOnce({ values: { S: SECRET } }) }],
    bulkActions: [{ name: 'roll', label: 'Roll', run: (rows: Key[]) => showOnce({ values: { S: `${rows.length}` } }) }],
    ...extra,
  } as never)

  definePanel({
    theme,
    path,
    resources: [resource],
    plugins: [{ name: 'log', onChange: (change: RecordChange) => void told.push(change) } as never],
  })

  return { path, told }
}

/** What an action answered, and every header it would send. */
async function answered(run: () => Promise<unknown>) {
  let sent = ''
  const data = await withRequest(new Request('http://panel.test/admin'), () =>
    withResponseDraft(({ taken }) =>
      withCache(run).finally(() => (sent = decodeURIComponent(JSON.stringify([...taken()])))),
    ),
  )

  return { data, sent }
}

const named = (name = 'New') => {
  const data = new FormData()
  data.append('name', name)

  return data
}

describe('what is shown once', () => {
  test("is a create's answer, with where the save goes once it is read", async () => {
    const { path, told } = keys()
    const { data, sent } = await answered(() => acting.saveRecord(path, 'keys', null, named()))

    expect(data).toEqual({
      shown: { title: 'Your API key', values: { 'Secret key': SECRET } },
      to: `${path}/keys`,
    })
    expect(sent).not.toContain(SECRET)
    expect(JSON.stringify(told)).not.toContain(SECRET)
  })

  test("follows the resource's afterSave", async () => {
    const { path } = keys({ afterSave: 'edit' })

    expect((await answered(() => acting.saveRecord(path, 'keys', null, named()))).data).toMatchObject({
      to: `${path}/keys/2`,
    })
  })

  test('is answered by a create in a sheet, beside the option a relation picks', async () => {
    const { path } = keys()
    const shown = { title: 'Your API key', values: { 'Secret key': SECRET } }

    expect((await answered(() => acting.quickCreateRecord(path, 'keys', 'list', named()))).data).toEqual({ shown })
    expect((await answered(() => acting.quickCreateRecord(path, 'keys', 'pick', named()))).data).toEqual({
      value: '3',
      label: 'New',
      shown,
    })
  })

  test("is a row's, a resource's or a bulk action's answer, and the toast still says it ran", async () => {
    const { path } = keys()
    const roll = await answered(() => acting.rowAction(path, 'keys', 'list', 'roll', '1'))

    expect(roll.data).toEqual({ shown: { values: { 'Secret key': SECRET } } })
    expect(roll.sent).toContain('Key rolled.')
    expect(roll.sent).not.toContain(SECRET)
    expect((await answered(() => acting.rowAction(path, 'keys', 'list', 'pause', '1'))).data).toBeUndefined()
    expect((await answered(() => acting.resourceAction(path, 'keys', 'signing'))).data).toEqual({
      shown: { values: { S: SECRET } },
    })
    expect((await answered(() => acting.bulkRecords(path, 'keys', 'roll', ['1']))).data).toEqual({
      shown: { values: { S: '1' } },
    })
  })

  test('is read before the page of a record the action removed is left', async () => {
    const { path } = keys()
    const input = new FormData()
    input.append('why', 'old')

    expect((await answered(() => acting.rowActionInput(path, 'keys', 'record', 'retire', '1', input))).data).toEqual({
      shown: { values: { Receipt: SECRET } },
      to: `${path}/keys`,
    })
  })

  test('is something', () => {
    expect(() => showOnce({ values: {} })).toThrow('no values to show')
  })
})

describe('the dialog', () => {
  beforeAll(() => {
    GlobalRegistrator.register({ url: 'https://example.test/' })
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  })

  afterAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
    await GlobalRegistrator.unregister()
  })

  const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)))

  test("shows a form's answer until it is said to be copied, whatever key is pressed", async () => {
    const { createRoot } = await import('react-dom/client')
    const { ResourceForm } = await import('../src/shadcn/resource-form.js')
    const { ShownOnce } = await import('../src/shadcn/show-once.js')
    const { PressMessages } = await import('../src/shadcn/messages.js')
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)

    await act(async () =>
      root.render(
        <PressMessages messages={english}>
          <ResourceForm
            action={async () => ({ data: { shown: { values: { 'Secret key': SECRET } } } })}
            fields={fieldsOf(form, {})}
            values={{ name: 'New' }}
            submit="Create"
            cancel="/"
          />
          <ShownOnce />
        </PressMessages>,
      ),
    )
    await wait(20)

    const dialog = () => document.querySelector('[role=alertdialog]')

    expect(dialog()).toBeNull()

    await act(async () => host.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
    await wait(100)

    expect(dialog()?.textContent).toContain(SECRET)
    expect(dialog()?.textContent).toContain('It is not shown again.')
    expect(dialog()?.querySelector('[aria-label="Copy Secret key"]')).not.toBeNull()

    await act(async () => {
      dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await wait(50)
    expect(dialog()?.textContent).toContain(SECRET)

    const done = [...dialog()!.querySelectorAll('button')].find((button) => button.textContent === "I've copied it")!
    await act(async () => done.click())
    await wait(300)
    expect(document.body.textContent).not.toContain(SECRET)

    await act(async () => root.unmount())
    host.remove()
  })
})
