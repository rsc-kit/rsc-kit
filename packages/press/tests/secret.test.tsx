// A secret field holds a credential - an API key, a signing secret, an SMTP
// password. It is written and never read back: the browser is told whether
// one is stored and nothing more, a save that leaves it empty keeps it, and
// only Clear empties it. Nothing that shows a record may name one.

import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import * as z from 'zod'
import { isActionValidationError } from '@rsc-kit/core/action'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { draw } from './draw'
import { saveRecord, submitForm } from './acting'
import { definePanel } from '../src/admin/panel'
import type { FormProps } from '../src/admin/theme'
import { defineBlock } from '../src/blocks'
import { defineBlueprint } from '../src/forms/blueprint'
import type { FormProps as BlueprintProps } from '../src/forms/theme'
import { memorySource } from '../src/memory'
import { definePlugin } from '../src/plugin'
import type { RecordChange } from '../src/plugin'
import { browserChecks, defineResource, fieldsOf } from '../src/resource'
import { BlueprintForm } from '../src/shadcn/blueprint-form'
import { ResourceForm } from '../src/shadcn/resource-form'
import { CLEAR_SECRET } from '../src/values'
import { theme } from './theme'

const SECRET = 'sk_live_51HxQnotarealkeyatall'

type Account = { id: number; name: string; apiKey: string | null }

const accountForm = z.object({
  name: z.string().min(1),
  apiKey: z
    .string()
    .regex(/^sk_[a-z]+_\w+$/)
    .min(12)
    .nullable()
    .optional(),
})

let panels = 0

function accounts(options: Record<string, unknown> = {}, rows: Account[] = [{ id: 1, name: 'Mail', apiKey: SECRET }]) {
  const path = `/secret-${++panels}`
  const resource = defineResource<Account>()({
    name: 'accounts',
    key: 'id',
    title: 'name',
    source: memorySource<Account, z.infer<typeof accountForm>>(
      rows.map((row) => ({ ...row })),
      'id',
      (id, values) => ({ id, name: values.name, apiKey: values.apiKey ?? null }),
    ),
    table: (col) => [col.text('name')],
    form: accountForm,
    fields: { apiKey: { type: 'secret', label: 'API key' } },
    export: true,
    ...options,
  })
  const drawn: { form?: FormProps } = {}
  const seen: RecordChange[] = []
  const panel = definePanel({
    theme: { ...theme, Form: (props) => ((drawn.form = props), null) },
    path,
    resources: [resource],
    plugins: [definePlugin({ name: 'log', onChange: (change) => void seen.push(change) })],
  })
  const stored = async () =>
    (await resource.source.list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, { tenant: null }))
      .rows

  return { path, panel, resource, drawn, seen, stored }
}

const visit = <T,>(url: string, run: () => Promise<T>) =>
  withRequest(new Request(`http://panel.test${url}`), () => withCache(run))

const posted = (values: Record<string, string | string[]>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(values)) for (const one of [value].flat()) data.append(name, one)

  return data
}

/** A save ends in redirect(), which throws its signal: run it and keep going, a refusal kept. */
const settled = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (isActionValidationError(error) ? error.errors : null),
  )

/** Every lazy control resolved, as a server render waits for them. */
const html = (node: ReactNode) =>
  renderToReadableStream(node).then(async (stream) => (await stream.allReady, new Response(stream).text()))

async function editPage(made: ReturnType<typeof accounts>, id = '1') {
  await visit(`${made.path}/accounts/${id}`, () =>
    draw(
      made.panel.Edit({
        params: Promise.resolve({ resource: 'accounts', id }),
        searchParams: Promise.resolve(undefined as never),
      }) as never,
    ),
  )

  return made.drawn.form!
}

describe('a secret field', () => {
  test('is write-only, with nothing for the browser to check: no pattern, no lengths, not in browserChecks', () => {
    const fields = fieldsOf(accountForm, { apiKey: { type: 'secret' } })
    const apiKey = fields.find((field) => field.name === 'apiKey')!

    expect(apiKey).toMatchObject({ type: 'secret', writeOnly: true })
    expect(apiKey.pattern).toBeUndefined()
    expect(apiKey.minLength).toBeUndefined()

    for (const editing of [false, true]) {
      const checks = browserChecks(accountForm, fields, editing)

      expect(Object.keys(checks!.schema.properties)).toEqual(['name'])
      expect(JSON.stringify(checks)).not.toContain('sk_')
    }
  })

  test('on an edit, hands the form whether one is stored and never the value: not in its props, not in the HTML', async () => {
    const made = accounts()
    const props = await editPage(made)

    expect(props.values).toEqual({ name: 'Mail' })
    expect(props.fields.find((field) => field.name === 'apiKey')).toMatchObject({ stored: true, required: false })
    expect(props.checks ? JSON.stringify(props.checks) : '').not.toContain('apiKey')

    // Every prop the page hands the theme, which is what crosses to the browser.
    const crossing = JSON.stringify(props, (_, value) => (typeof value === 'function' ? undefined : value))

    expect(crossing).not.toContain(SECRET)

    const page = await html(<ResourceForm {...props} />)

    expect(page).not.toContain(SECRET)
    expect(page).toMatch(/<input[^>]*type="password"[^>]*>/)

    const input = /<input[^>]*name="apiKey"[^>]*>/.exec(page)![0]

    expect(input).toContain('type="password"')
    expect(input.toLowerCase()).toContain('autocomplete="new-password"')
    expect(input).not.toContain('value=')
    expect(page).toContain('>Set<')
    expect(page).toContain(`name="${CLEAR_SECRET}"`)
    expect(page).toContain('value="apiKey"')
    expect(page).toContain('aria-label="Show password"')
  })

  test('says Not set, with nothing to clear, on a record without one', async () => {
    const made = accounts({}, [{ id: 1, name: 'Mail', apiKey: null }])
    const props = await editPage(made)
    const page = await html(<ResourceForm {...props} />)

    expect(props.fields.find((field) => field.name === 'apiKey')?.stored).toBe(false)
    expect(page).toContain('>Not set<')
    expect(page).not.toContain(CLEAR_SECRET)
  })

  test('has no Clear where the schema requires one: it is replaced, never emptied', async () => {
    const made = accounts({ form: z.object({ name: z.string(), apiKey: z.string().min(1) }) })
    const page = await html(<ResourceForm {...await editPage(made)} />)

    expect(page).toContain('>Set<')
    expect(page).not.toContain(CLEAR_SECRET)
  })

  test('left empty on an edit keeps what is stored: the update is not given it', async () => {
    const made = accounts()

    expect(await settled(saveRecord(made.path, 'accounts', '1', posted({ name: 'Mailer', apiKey: '' })))).toBeNull()
    expect(await made.stored()).toEqual([{ id: 1, name: 'Mailer', apiKey: SECRET }])
  })

  test('typed in replaces it, checked by the schema on the server', async () => {
    const made = accounts()

    expect(
      await settled(saveRecord(made.path, 'accounts', '1', posted({ name: 'Mail', apiKey: 'sk_test_another' }))),
    ).toBeNull()
    expect((await made.stored())[0]!.apiKey).toBe('sk_test_another')
    expect(
      Object.keys((await settled(saveRecord(made.path, 'accounts', '1', posted({ name: 'Mail', apiKey: 'nope' }))))!),
    ).toEqual(['apiKey'])
  })

  test('cleared is emptied - null where the schema takes it - whatever was typed', async () => {
    const made = accounts()

    expect(
      await settled(
        saveRecord(
          made.path,
          'accounts',
          '1',
          posted({ name: 'Mail', apiKey: 'sk_test_typed', [CLEAR_SECRET]: 'apiKey' }),
        ),
      ),
    ).toBeNull()
    expect((await made.stored())[0]!.apiKey).toBeNull()
  })

  test('cleared where the schema takes no null is emptied to an empty string, for the schema to judge', async () => {
    const strict = z.object({ name: z.string(), token: z.string().optional() })
    const fields = fieldsOf(strict, { token: { type: 'secret' } })
    const { valuesFrom } = await import('../src/values')

    expect(valuesFrom({ fields }, posted({ name: 'a', token: '', [CLEAR_SECRET]: 'token' }), true)).toEqual({
      name: 'a',
      token: '',
    })
    // Another field's Clear does not reach it.
    expect(valuesFrom({ fields }, posted({ name: 'a', token: '', [CLEAR_SECRET]: 'other' }), true)).toEqual({
      name: 'a',
    })
  })

  test('left empty on a create is no value; required by the schema, it is refused', async () => {
    const made = accounts({}, [])

    expect(await settled(saveRecord(made.path, 'accounts', null, posted({ name: 'Mail', apiKey: '' })))).toBeNull()
    expect(await made.stored()).toEqual([{ id: 1, name: 'Mail', apiKey: null }])

    const required = z.object({ name: z.string(), apiKey: z.string().min(1) })
    const strict = accounts({ form: required }, [])

    expect(
      Object.keys((await settled(saveRecord(strict.path, 'accounts', null, posted({ name: 'Mail', apiKey: '' }))))!),
    ).toEqual(['apiKey'])
  })

  test('is not told to a plugin: onChange gets the saved values without it', async () => {
    const made = accounts()

    await settled(saveRecord(made.path, 'accounts', '1', posted({ name: 'Mail', apiKey: 'sk_test_another' })))
    await settled(saveRecord(made.path, 'accounts', null, posted({ name: 'New', apiKey: 'sk_test_brandnew' })))

    expect(made.seen.map((change) => change.values)).toEqual([{ name: 'Mail' }, { name: 'New' }])
    expect(JSON.stringify(made.seen)).not.toContain('sk_test')
  })

  test('is refused as a column - so never in the CSV - as a filter, and as the title', () => {
    expect(() => accounts({ table: (col: any) => [col.text('name'), col.text('apiKey')] })).toThrow(
      "[press] accounts's apiKey is a secret field, and a column would show it",
    )
    expect(() => accounts({ filters: [{ key: 'apiKey', type: 'text' }] })).toThrow(
      "[press] accounts's apiKey is a secret field, and a filter would show it",
    )
    expect(() => accounts({ title: 'apiKey' })).toThrow(
      "[press] accounts's apiKey is a secret field, and the title would show it",
    )
  })

  test("is not in the CSV export, which is the table's columns", async () => {
    const made = accounts()
    const response = await visit(`${made.path}/accounts/export`, () =>
      made.panel.export(new Request(`http://panel.test${made.path}/accounts/export`), {
        params: Promise.resolve({ resource: 'accounts' }),
      }),
    )
    const csv = await response.text()

    expect(csv).toContain('Mail')
    expect(csv).not.toContain(SECRET)
  })

  test('is a field of the form, not of a block', () => {
    const credential = defineBlock({
      name: 'credential',
      form: z.object({ token: z.string() }),
      fields: { token: { type: 'secret' } },
      render: () => null,
    })

    expect(() =>
      fieldsOf(z.object({ body: z.array(z.any()) }), { body: { type: 'blocks', blocks: [credential] } }),
    ).toThrow(
      '[press] the block credential in body has the secret field token; a secret is a field of the form, not of a block',
    )
  })

  test("is not in a list's rows", () => {
    expect(() =>
      fieldsOf(z.object({ keys: z.array(z.object({ token: z.string() })) }), {
        keys: { fields: { token: { type: 'secret' } } },
      }),
    ).toThrow('a row is saved whole')
  })
})

describe('a secret field in a blueprint', () => {
  const smtp = z.object({ host: z.string(), password: z.string().min(1).nullable().optional() })
  const updates: [string, Record<string, unknown>][] = []
  const shown: { props?: BlueprintProps } = {}
  const settings = defineBlueprint({
    name: 'secret-smtp',
    theme: { BlueprintForm: (props: BlueprintProps) => ((shown.props = props), null) },
    honeypot: false,
    form: smtp,
    fields: { password: { type: 'secret' } },
    handle: () => undefined,
    update: (values, key) => void updates.push([key, values]),
  })

  test('is drawn on an edit as stored, never with the value', async () => {
    await draw(settings.Form({ id: 'mail', values: { host: 'smtp.example.com', password: SECRET } }))

    const props = shown.props!

    expect(props.values).toEqual({ host: 'smtp.example.com' })
    expect(props.fields.find((field) => field.name === 'password')).toMatchObject({ type: 'secret', stored: true })
    expect(JSON.stringify(props, (_, value) => (typeof value === 'function' ? undefined : value))).not.toContain(SECRET)

    const page = await html(<BlueprintForm {...props} />)

    expect(page).not.toContain(SECRET)
    expect(/<input[^>]*name="password"[^>]*>/.exec(page)![0]).toContain('type="password"')
    expect(page).toContain('>Set<')
  })

  test('says nothing of what is stored on a create', async () => {
    await draw(settings.Form({}))

    expect(shown.props!.fields.find((field) => field.name === 'password')!.stored).toBeUndefined()
  })

  test('left empty is left out of the update; cleared is handed it empty', async () => {
    updates.length = 0
    await submitForm('secret-smtp', 'mail', posted({ host: 'smtp.example.com', password: '' }))
    await submitForm(
      'secret-smtp',
      'mail',
      posted({ host: 'smtp.example.com', password: '', [CLEAR_SECRET]: 'password' }),
    )

    expect(updates).toEqual([
      ['mail', { host: 'smtp.example.com' }],
      ['mail', { host: 'smtp.example.com', password: null }],
    ])
  })
})
