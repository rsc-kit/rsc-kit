// Every action is declared: guarded or public, or it does not run.
//
// Every export of a "use server" module is an HTTP endpoint, whether anything
// in the app calls it or not. A helper exported for a sibling file was
// callable by anyone with any arguments, and nothing said so. So the builder
// marks what it builds with who may call it, the engine refuses anything
// unmarked, and an action receives only what a schema checked.

import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import {
  actionStanding,
  createActionClient,
  formData,
  hostTarget,
  probeAction,
  refuse,
  takesArgs,
} from '../../src/action'
import { engineAction } from '../../src/engineAction'
import { markHostAction } from '../../src/formArgs'
import { isQuery } from '../../src/query'
import { ServerAuthenticationError } from '../../src/js/errors'

const client = createActionClient()
const authed = client.use(async ({ next }) => next({ ctx: { user: 'ada' } }))
const open = client.public()

describe('an action says who may call it', () => {
  test('a client with a check builds guarded actions, and guarded reads', () => {
    expect(actionStanding(authed.handler(async () => 1))).toBe('guarded')
    expect(actionStanding(authed.query(async () => 1))).toBe('guarded')
  })

  test('a client that said .public() builds public ones', () => {
    expect(actionStanding(open.handler(async () => 1))).toBe('public')

    const read = open.query(async () => 1)

    expect(actionStanding(read)).toBe('public')
    expect(isQuery(read)).toBe(true)
  })

  test('.public() wins over .use(): a rate limit is not a check on who is calling', () => {
    expect(actionStanding(authed.public().handler(async () => 1))).toBe('public')
    expect(actionStanding(open.use(async ({ next }) => next()).handler(async () => 1))).toBe('public')
  })

  test('a client with neither builds undeclared actions', () => {
    expect(actionStanding(client.handler(async () => 1))).toBe('undeclared')
    expect(actionStanding(client.input(z.object({ a: z.string() })).query(async () => 1))).toBe('undeclared')
  })

  test('a plain function is undeclared, and so is anything that is not one', () => {
    expect(actionStanding(async () => 1)).toBe('undeclared')
    expect(actionStanding(null)).toBe('undeclared')
    expect(actionStanding({})).toBe('undeclared')
  })

  test("a backend stub and the engine's own action are their own", () => {
    const stub = markHostAction(async () => 1, 'Orders.create')

    expect(actionStanding(stub)).toBe('host')
    expect(hostTarget(stub)).toBe('Orders.create')
    expect(hostTarget(async () => 1)).toBeNull()
    expect(actionStanding(engineAction(async () => 1))).toBe('engine')
  })

  test('the mark survives a second copy of the module', () => {
    const marked = async () => 1

    Object.defineProperty(marked, Symbol.for('@rsc-kit/core.action-public'), { value: true })

    expect(actionStanding(marked)).toBe('public')
  })
})

describe('no schema, no input', () => {
  test('a form posted to an action with no .input() is dropped, not delivered', async () => {
    let seen: unknown = 'not called'
    const signOut = authed.handler(async ({ input }) => {
      seen = input

      return 'out'
    })
    const form = new FormData()

    form.set('anything', 'x')

    expect(await signOut(form)).toEqual({ data: 'out' })
    expect(seen).toBeUndefined()
  })

  test('anything else sent to it is refused before a check or the body runs', async () => {
    let ran = false
    const act = client
      .use(async ({ next }) => {
        ran = true

        return next()
      })
      .handler(async () => 'never')

    await expect((act as (input: unknown) => Promise<unknown>)({ id: 1 })).rejects.toThrow(
      'called with arguments it does not declare',
    )
    expect(ran).toBe(false)
  })

  test('a read with no .input() takes nothing either', async () => {
    const read = open.query(async () => 'ok')

    await expect((read as (input: unknown) => Promise<unknown>)('x')).rejects.toThrow(
      'called with arguments it does not declare',
    )
  })

  test('action() and action(undefined) are the same call', async () => {
    const act = authed.handler(async () => 'ok')

    expect(await (act as (input?: unknown) => Promise<unknown>)(undefined)).toEqual({ data: 'ok' })
  })
})

describe('bound arguments are declared and checked', () => {
  const save = authed
    .args(z.tuple([z.string(), z.coerce.number()]))
    .input(z.object({ title: z.string() }))
    .handler(async ({ args, input }) => ({ args, input }))

  test('they arrive parsed, before the input', async () => {
    const bound = save.bind(null, 'acme', 7)

    expect(await bound({ title: 'Hello' })).toEqual({ data: { args: ['acme', 7], input: { title: 'Hello' } } })
    expect(takesArgs(save)).toBe(true)
    expect(takesArgs(authed.handler(async () => 1))).toBe(false)
  })

  test('bound to a form, the form is the input', async () => {
    const form = new FormData()

    form.set('title', 'From a form')

    expect(await save.bind(null, 'acme', 7)(form)).toEqual({
      data: { args: ['acme', 7], input: { title: 'From a form' } },
    })
  })

  test('arguments that do not fit are refused for the whole form, and the body does not run', async () => {
    let ran = false
    const act = authed.args(z.tuple([z.number()])).handler(async () => {
      ran = true
    })

    const result = await (act as (...a: unknown[]) => Promise<unknown>)('not a number')

    expect(result).toMatchObject({ validationErrors: { '': [expect.any(String)] } })
    expect(ran).toBe(false)
  })

  test('without .args(), a bound argument is refused', async () => {
    const act = authed.input(z.object({ title: z.string() })).handler(async () => 'never')

    await expect((act as (...a: unknown[]) => Promise<unknown>)('acme', { title: 'x' })).rejects.toThrow(
      'called with arguments it does not declare',
    )
  })

  test('.args() with no .input() takes the form a <form> posts and drops it', async () => {
    const remove = authed.args(z.tuple([z.string()])).handler(async ({ args, input }) => ({ args, input }))

    expect(await remove.bind(null, 'r1')(new FormData())).toEqual({ data: { args: ['r1'], input: undefined } })
  })
})

describe('.input(formData): the posted form, unread', () => {
  const kept = open
    .args(z.tuple([z.string()]))
    .input(formData)
    .handler(async ({ args, input }) => ({
      to: args[0],
      form: input instanceof FormData,
      file: (input.get('photo') as File).name,
      tags: input.getAll('tags'),
    }))

  test('arrives as the FormData itself, files and repeated names as posted', async () => {
    const form = new FormData()

    form.append('photo', new File(['x'], 'a.png', { type: 'image/png' }))
    form.append('tags', 'a')
    form.append('tags', 'b')

    expect((await kept('/admin', form)).data).toEqual({ to: '/admin', form: true, file: 'a.png', tags: ['a', 'b'] })
  })

  test('anything that is not a form is refused, and the body does not run', async () => {
    let ran = false
    const save = open.input(formData).handler(async () => {
      ran = true
    })

    expect((await save({ photo: 'x' } as never)).validationErrors).toBeDefined()
    expect(ran).toBe(false)
  })
})

describe('middleware sees what was checked', () => {
  test('the parsed arguments and input, so a check can depend on them', async () => {
    const seen: unknown[] = []
    const act = client
      .args(z.tuple([z.coerce.number()]))
      .input(z.object({ name: z.string() }))
      .use(async ({ args, input, next }) => {
        seen.push(args, input)

        return next()
      })
      .handler(async () => 'ok')

    expect(await act.bind(null, '3')({ name: 'Ada' })).toEqual({ data: 'ok' })
    expect(seen).toEqual([[3], { name: 'Ada' }])
  })

  test('and validation runs before any of them', async () => {
    let ran = false
    const act = client
      .use(async ({ next }) => {
        ran = true

        return next()
      })
      .input(z.object({ name: z.string() }))
      .handler(async () => 'ok')

    expect(await (act as (input: unknown) => Promise<unknown>)({ name: 1 })).toMatchObject({ validationErrors: {} })
    expect(ran).toBe(false)
  })
})

describe('the probe: does a stranger get past the checks?', () => {
  test('a check that refuses is refused, and the body never runs', async () => {
    let ran = false
    const act = client
      .use(async () => {
        throw new ServerAuthenticationError('Sign in first.')
      })
      .handler(async () => {
        ran = true
      })

    expect(await probeAction(act)).toBe('refused')
    expect(ran).toBe(false)
  })

  test('a refuse() is refused too', async () => {
    const act = client.use(async () => refuse('No.')).handler(async () => 1)

    expect(await probeAction(act)).toBe('refused')
  })

  test('a check that lets everyone through passed, and the body still never runs', async () => {
    let ran = false
    const act = authed.handler(async () => {
      ran = true
    })

    expect(await probeAction(act)).toBe('passed')
    expect(ran).toBe(false)
  })

  test('a crash is not a refusal: it cannot be told which it meant', async () => {
    const act = client
      .use(async ({ input, next }) => {
        // Reads the input a probe never has.
        if ((input as unknown as { id: number }).id > 0) return next()

        return next()
      })
      .handler(async () => 1)

    expect(await probeAction(act)).toBe('errored')
  })

  test('a middleware that never called next() errored', async () => {
    const act = client.use(async () => undefined as never).handler(async () => 1)

    expect(await probeAction(act)).toBe('errored')
  })

  test('only a client-built action can be probed', () => {
    expect(probeAction(async () => 1)).toBeNull()
    expect(probeAction(markHostAction(async () => 1, 'Orders.create'))).toBeNull()
  })
})
