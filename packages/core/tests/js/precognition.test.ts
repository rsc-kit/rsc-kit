// Checking a form's fields before it is submitted - Laravel's Precognition,
// for any backend. What is pinned here is the safety of it: a check runs an
// action's guards and validation and never its body, and an action that
// cannot be checked that way is never run at all.

import { afterEach, describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { createActionClient, fieldErrors, formData } from '../../src/action'
import { CHECK_FIELD, checkOf, checkOnly } from '../../src/precognition'
import { fieldMatches } from '../../src/js/checkField'
import { withRequest } from '../../src/request'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('precognition.test.ts')

const FORMS = Symbol.for('rsc-kit.host-forms')
const globals = globalThis as Record<symbol, unknown>

afterEach(() => {
  delete globals[FORMS]
})

const form = (entries: Record<string, string>, check?: string[] | string) => {
  const data = new FormData()

  for (const [k, v] of Object.entries(entries)) data.append(k, v)
  if (check !== undefined) data.set(CHECK_FIELD, typeof check === 'string' ? check : JSON.stringify(check))

  return data
}

const inRequest = <T>(run: () => Promise<T>) => withRequest({ url: 'http://app.test/_rsc/action', headers: {} }, run)

describe('checkOf', () => {
  test('is null for an ordinary call', () => {
    expect(checkOf([form({ name: 'Ada' })])).toBeNull()
    expect(checkOf(['not a form'])).toBeNull()
  })

  test('reads the fields, and takes the mark out of the form', () => {
    const data = form({ name: 'Ada' }, ['name', 'email'])

    expect(checkOf([data])).toEqual(['name', 'email'])
    expect(data.has(CHECK_FIELD)).toBe(false)
    expect(data.get('name')).toBe('Ada')
  })

  // What the encoder sends for a FormData it does not take for one.
  test('reads the mark from a form that arrived as an object', () => {
    const fields: Record<string, string> = { name: 'Ada', [CHECK_FIELD]: '["name"]' }

    expect(checkOf([fields])).toEqual(['name'])
    expect(fields).toEqual({ name: 'Ada' })
  })

  test('an empty list is every field', () => {
    expect(checkOf([form({}, [])])).toEqual([])
  })

  // Whatever sent it meant a check. Read as no mark, it would be a submit.
  test('a mark it cannot read is still a check', () => {
    expect(checkOf([form({}, 'not json')])).toBe('malformed')
    expect(checkOf([form({}, '{"a":1}')])).toBe('malformed')
    // A * is one whole segment. Anywhere else the pattern is a regular
    // expression the visitor wrote, and a*a*a*a* backtracks for seconds.
    expect(checkOf([form({}, JSON.stringify(['a*a*a*a*a*a*a*a*']))])).toBe('malformed')
    expect(checkOf([form({}, JSON.stringify(['items.*.name', '*']))])).toEqual(['items.*.name', '*'])
    expect(checkOf([form({}, JSON.stringify(Array(1001).fill('a')))])).toBe('malformed')
  })
})

describe('fieldMatches', () => {
  test("Laravel's rule: exact, or * for one segment", () => {
    expect(fieldMatches('email', ['email'])).toBe(true)
    expect(fieldMatches('email', ['name'])).toBe(false)
    expect(fieldMatches('items.0.name', ['items.*.name'])).toBe(true)
    expect(fieldMatches('items.0.price', ['items.*.name'])).toBe(false)
    expect(fieldMatches('items.0.tags.1', ['items.*.name'])).toBe(false)
    expect(fieldMatches('anything', [])).toBe(true)
  })
})

describe('a createActionClient action', () => {
  const schema = z.object({ name: z.string().min(2, 'too short'), email: z.string().email('not an email') })

  test('runs its validation and never its body', async () => {
    let ran = false
    const action = createActionClient()
      .input(schema)
      .handler(async () => {
        ran = true
      })

    const checked = await inRequest(() => checkOnly(action, [form({ name: 'A', email: 'nope' })], ['name']))

    expect(checked).toEqual({ errors: { name: ['too short'] } })
    expect(ran).toBe(false)
  })

  test('answers nothing when the fields pass, whatever the others hold', async () => {
    let ran = false
    const action = createActionClient()
      .input(schema)
      .handler(async () => {
        ran = true
      })

    expect(await inRequest(() => checkOnly(action, [form({ name: 'Ada', email: 'nope' })], ['name']))).toEqual({})
    expect(ran).toBe(false)
  })

  test('runs its middleware, which is where the guards are', async () => {
    const action = createActionClient()
      .use(async () => {
        throw fieldErrors({ name: ['That name is reserved.'] })
      })
      .input(schema)
      .handler(async () => {})

    expect(await inRequest(() => checkOnly(action, [form({ name: 'root', email: 'a@b.co' })], ['name']))).toEqual({
      errors: { name: ['That name is reserved.'] },
    })
  })

  test('without an input schema it has nothing to check', async () => {
    const action = createActionClient().handler(async () => {})

    expect(await inRequest(() => checkOnly(action, [form({})], ['name']))).toEqual({ unsupported: true })
  })
  // A form posted whole is any form to its schema: what checks it is the
  // body, which a check must not run. .check() is how it is asked instead.
  test('with .check(), a form posted whole is answered by it, and the body never runs', async () => {
    let ran = false
    let asked: string[] = []
    const action = createActionClient()
      .args(z.tuple([z.string()]))
      .input(formData)
      .check(async ({ input, args: [kind], fields }) => {
        asked = fields
        const errors: Record<string, string[]> = {}

        if (String(input.get('name') ?? '').length < 2) errors.name = [`${kind} too short`]
        if (!String(input.get('email') ?? '').includes('@')) errors.email = ['not an email']
        if (Object.keys(errors).length > 0) fieldErrors(errors)
      })
      .handler(async () => {
        ran = true
      })
    const bound = (entries: Record<string, string>) => ['post', form(entries)]

    expect(await inRequest(() => checkOnly(action, bound({ name: 'A', email: 'nope' }), ['name']))).toEqual({
      errors: { name: ['post too short'] },
    })
    expect(asked).toEqual(['name'])
    expect(await inRequest(() => checkOnly(action, bound({ name: 'Ada', email: 'nope' }), ['name']))).toEqual({})
    expect(ran).toBe(false)
  })

  test('.check() is never run by a submit', async () => {
    let checked = false
    const action = createActionClient()
      .input(formData)
      .check(() => {
        checked = true
      })
      .handler(async () => 'saved')

    expect(await inRequest(() => action(form({ name: 'Ada' })))).toEqual({ data: 'saved' })
    expect(checked).toBe(false)
  })
})

describe('an action of the app own', () => {
  // A plain "use server" function cannot be told to stop before its body.
  test('is never run', async () => {
    let ran = false
    const action = async () => {
      ran = true
    }

    expect(await inRequest(() => checkOnly(action, [form({})], ['name']))).toEqual({ unsupported: true })
    expect(ran).toBe(false)
  })
})
