// A tenancy with no tenants() is Better Auth's organizations: listed, switched,
// created and edited through a real betterAuth(), by visitors with real sessions.

import { describe, expect, test } from 'bun:test'
import * as z from 'zod'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { lastLoginMethod, organization } from 'better-auth/plugins'
import { rscKitCookies } from '@rsc-kit/core/better-auth'
import { withCache } from '@rsc-kit/core/cache'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { isRedirectSignal } from '@rsc-kit/core/redirect'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { withRevalidation } from '@rsc-kit/core/revalidate'
import { registerTenant, switchTenant, updateTenant } from '../src/admin/actions'
import { definePanel } from '../src/admin/panel'
import type { PanelDefinition } from '../src/admin/panel'
import { panelAt } from '../src/admin/registry'
import { fromBetterAuth } from '../src/auth/better-auth'
import { builtInLimit, visitorKey } from '../src/auth/limit'
import { theme } from './theme'

type Plugin = Parameters<typeof organization>[0]
type Row = Record<string, unknown>

const CLOSED = ['/sign-in/email', '/sign-up/email', '/organization/create', '/organization/update']

function makeAuth(plugin: Plugin | null = {}, disabledPaths: string[] = CLOSED) {
  const rows: Record<string, Row[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    organization: [],
    member: [],
    invitation: [],
  }
  const auth = betterAuth({
    baseURL: 'http://panel.test',
    secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
    database: memoryAdapter(rows),
    emailAndPassword: { enabled: true },
    disabledPaths,
    logger: { disabled: true },
    plugins: [...(plugin ? [organization(plugin)] : []), lastLoginMethod(), rscKitCookies()],
  })

  return { auth, rows }
}

let panels = 0

function setUp(options: { plugin?: Plugin; tenancy?: Row; param?: boolean } = {}) {
  const n = ++panels
  const { auth, rows } = makeAuth(options.plugin)
  const path = options.param ? `/[team]/o${n}` : `/o${n}`
  const teams = `/teams-o${n}/new`
  const panel = definePanel({
    theme,
    path,
    resources: [],
    auth,
    login: false,
    tenancy: {
      label: 'Team',
      ...(options.param ? { param: 'team' } : {}),
      register: { path: teams },
      profile: {},
      ...options.tenancy,
    },
  } as PanelDefinition)

  return { auth, rows, panel, path, teams, tenancy: () => panelAt(path).tenancy! }
}

type Outcome = { to: string } | { notFound: true } | { errors: unknown } | { refused: string } | { value: unknown }

/** One request by this visitor: what it answered, and the cookies the browser has after it. */
async function as(cookie: string, run: () => Promise<unknown>): Promise<{ outcome: Outcome; cookie: string }> {
  return withRequest(new Request('http://panel.test/x', { method: 'POST', headers: { cookie } }), () =>
    withRevalidation(() =>
      withResponseDraft(async ({ taken }) => {
        let outcome: Outcome

        try {
          const value = await withCache(run)
          const answer = value as { validationErrors?: unknown; serverError?: string } | undefined

          outcome = answer?.validationErrors
            ? { errors: answer.validationErrors }
            : answer?.serverError !== undefined
              ? { refused: answer.serverError }
              : { value }
        } catch (error) {
          if (isRedirectSignal(error)) outcome = { to: (error as { location: string }).location }
          else if (isNotFoundSignal(error)) outcome = { notFound: true }
          else throw error
        }

        const jar = new Map(
          cookie
            .split('; ')
            .filter(Boolean)
            .map((pair) => [pair.slice(0, pair.indexOf('=')), pair]),
        )

        for (const set of taken().getSetCookie()) {
          const pair = set.split(';')[0]!

          jar.set(pair.slice(0, pair.indexOf('=')), pair)
        }

        return { outcome, cookie: [...jar.values()].join('; ') }
      }),
    ),
  )
}

const signedUp = async ({ auth }: ReturnType<typeof setUp>, name: string) =>
  (
    await as('', () =>
      auth.api.signUpEmail({ body: { name, email: `${name}@press.test`, password: 'correct-horse-battery' } }),
    )
  ).cookie

const form = (fields: Record<string, string>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(fields)) data.set(name, value)

  return data
}

const create = (setup: ReturnType<typeof setUp>, cookie: string, fields: Record<string, string>) =>
  as(cookie, () => registerTenant(setup.teams, form(fields)) as Promise<unknown>)

const now = async (setup: ReturnType<typeof setUp>, cookie: string) =>
  (
    await as(cookie, async () => ({
      theirs: (await setup.tenancy().tenants()).map(({ name }) => name),
      current:
        (await (setup.tenancy() as unknown as { current(): Promise<{ name: string } | null> }).current())?.name ?? null,
    }))
  ).outcome

describe("a visitor's organizations are the panel's tenants", () => {
  test('one with none is sent to create one, and is its owner, in it', async () => {
    const setup = setUp()
    const ada = await signedUp(setup, 'ada')

    expect((await as(ada, () => setup.panel.middleware({}) as Promise<unknown>)).outcome).toEqual({ to: setup.teams })

    const made = await create(setup, ada, { name: 'Acme Café' })

    expect(made.outcome).toEqual({ to: setup.path })
    expect(setup.rows.organization).toMatchObject([{ name: 'Acme Café', slug: 'acme-cafe' }])
    expect(setup.rows.member).toMatchObject([{ role: 'owner' }])
    expect(await now(setup, made.cookie)).toEqual({ value: { theirs: ['Acme Café'], current: 'Acme Café' } })
    expect((await as(made.cookie, () => setup.panel.middleware({}) as Promise<unknown>)).outcome).toEqual({
      value: undefined,
    })
  })

  test('switched on the session; a new session starts in the first', async () => {
    const setup = setUp()
    let ada = await signedUp(setup, 'ada')

    ada = (await create(setup, ada, { name: 'Acme' })).cookie
    ada = (await create(setup, ada, { name: 'Globex' })).cookie
    expect(await now(setup, ada)).toEqual({ value: { theirs: ['Acme', 'Globex'], current: 'Globex' } })

    const acme = String(setup.rows.organization![0]!.id)

    ada = (await as(ada, () => switchTenant(setup.path, acme) as Promise<unknown>)).cookie
    expect(await now(setup, ada)).toMatchObject({ value: { current: 'Acme' } })

    const again = await as('', () =>
      setup.auth.api.signInEmail({ body: { email: 'ada@press.test', password: 'correct-horse-battery' } }),
    )

    expect(await now(setup, again.cookie)).toMatchObject({ value: { current: 'Acme' } })
  })

  test("another visitor's is never theirs, and cannot be switched to or edited", async () => {
    const setup = setUp()
    const ada = (await create(setup, await signedUp(setup, 'ada'), { name: 'Acme' })).cookie
    const eve = (await create(setup, await signedUp(setup, 'eve'), { name: 'Evil' })).cookie
    const acme = setup.rows.organization!.find(({ name }) => name === 'Acme')!

    expect(await now(setup, eve)).toEqual({ value: { theirs: ['Evil'], current: 'Evil' } })

    const switched = await as(eve, () => switchTenant(setup.path, String(acme.id)) as Promise<unknown>)

    expect(switched.outcome).toHaveProperty('refused')
    expect(await now(setup, eve)).toMatchObject({ value: { current: 'Evil' } })

    // A session naming one she is not in - removed since, say - falls back to hers.
    const { userId } = setup.rows.member!.find(({ organizationId }) => organizationId === acme.id)!

    for (const session of setup.rows.session!) if (session.userId !== userId) session.activeOrganizationId = acme.id
    expect(await now(setup, eve)).toMatchObject({ value: { current: 'Evil' } })
    expect(await now(setup, ada)).toMatchObject({ value: { current: 'Acme' } })
  })

  test('with param, the url names it and the visitor lands there', async () => {
    const setup = setUp({ param: true })
    const ada = await signedUp(setup, 'ada')
    const { outcome } = await create(setup, ada, { name: 'Acme' })

    expect(outcome).toEqual({ to: setup.path.replace('[team]', String(setup.rows.organization![0]!.id)) })
  })
})

describe('creating one', () => {
  test('a name another has still makes one, under a slug of its own', async () => {
    const setup = setUp()

    await create(setup, await signedUp(setup, 'ada'), { name: 'Acme' })

    const second = await create(setup, await signedUp(setup, 'bob'), { name: 'Acme' })

    expect(second.outcome).toEqual({ to: setup.path })
    expect(setup.rows.organization!.map(({ slug }) => slug)).toEqual([
      'acme',
      expect.stringMatching(/^acme-[0-9a-f]{8}$/),
    ])
  })

  test("a name with nothing a slug keeps gets one anyway, and an empty one is the form's error", async () => {
    const setup = setUp()
    const ada = await signedUp(setup, 'ada')

    expect((await create(setup, ada, { name: '  ' })).outcome).toHaveProperty('errors.name')
    expect(setup.rows.organization).toEqual([])
    expect((await create(setup, ada, { name: '東京' })).outcome).toEqual({ to: setup.path })
    expect(String(setup.rows.organization![0]!.slug)).toMatch(/^[a-z0-9-]+$/)
  })

  test('the form is the app’s, and organization() says what Better Auth keeps', async () => {
    const setup = setUp({
      plugin: {
        schema: { organization: { additionalFields: { city: { type: 'string' }, zone: { type: 'string' } } } },
      },
      tenancy: {
        register: {
          path: '/teams-own/new',
          form: z.object({ name: z.string(), city: z.string() }),
          organization: ({ name, city }: { name: string; city: string }) => ({ name, city, zone: `America/${city}` }),
        },
      },
    })
    const ada = await signedUp(setup, 'ada')

    await as(ada, () => registerTenant('/teams-own/new', form({ name: 'Acme', city: 'Jamaica' })) as Promise<unknown>)
    expect(setup.rows.organization).toMatchObject([{ name: 'Acme', city: 'Jamaica', zone: 'America/Jamaica' }])
  })

  test("a slug the app gives that is taken, and the plugin's limit, are said over the form", async () => {
    const register = { path: '/teams-slug/new', organization: ({ name }: { name: string }) => ({ name, slug: 'one' }) }
    const setup = setUp({ plugin: { organizationLimit: 1 }, tenancy: { register } })
    const make = async (cookie: string) =>
      as(cookie, () => registerTenant('/teams-slug/new', form({ name: 'One' })) as Promise<unknown>)
    const ada = (await make(await signedUp(setup, 'ada'))).cookie
    const words = await panelAt(setup.path).messages({})

    expect((await make(await signedUp(setup, 'bob'))).outcome).toEqual({ refused: words.tenantTaken })
    expect((await make(ada)).outcome).toEqual({ refused: words.tenantLimit })
    expect(setup.rows.organization).toHaveLength(1)
  })

  test('one Better Auth does not let create any has no page and no action', async () => {
    const setup = setUp({
      plugin: { allowUserToCreateOrganization: async ({ email }) => email === 'ada@press.test' },
    })
    const bob = await signedUp(setup, 'bob')

    expect((await create(setup, bob, { name: 'Bob' })).outcome).toHaveProperty('refused')
    expect((await as(bob, () => setup.panel.middleware({}) as Promise<unknown>)).outcome).toEqual({ notFound: true })
    expect(setup.rows.organization).toEqual([])
    expect((await create(setup, await signedUp(setup, 'ada'), { name: 'Ada' })).outcome).toEqual({ to: setup.path })
  })

  test('a visitor not signed in creates nothing', async () => {
    const setup = setUp()

    expect((await create(setup, '', { name: 'Nobody' })).outcome).toHaveProperty('refused')
    expect(setup.rows.organization).toEqual([])
  })
})

describe("editing the current one is its members' whose role may", () => {
  test('an owner renames it; a member is refused', async () => {
    const setup = setUp()
    const ada = (await create(setup, await signedUp(setup, 'ada'), { name: 'Acme' })).cookie
    const bob = await signedUp(setup, 'bob')
    const save = async (cookie: string, name: string) =>
      (await as(cookie, () => updateTenant(setup.path, form({ name })) as Promise<unknown>)).outcome

    await setup.auth.api.addMember({
      body: {
        userId: String(setup.rows.user!.find(({ name }) => name === 'bob')!.id),
        organizationId: String(setup.rows.organization![0]!.id),
        role: 'member',
      },
    })

    expect(await save(bob, 'Bobs')).toHaveProperty('refused')
    expect(setup.rows.organization).toMatchObject([{ name: 'Acme' }])
    expect(await save(ada, 'Acme Two')).not.toHaveProperty('refused')
    expect(setup.rows.organization).toMatchObject([{ name: 'Acme Two', slug: 'acme' }])
  })
})

describe('what cannot work fails at definePanel', () => {
  const at = (more: Row, auth: ReturnType<typeof makeAuth>['auth'] | undefined) => () =>
    definePanel({
      theme,
      path: `/o-bad${++panels}`,
      resources: [],
      auth,
      ...(auth && { login: false }),
      ...more,
    } as PanelDefinition)
  const register = { path: '/teams-bad/new', form: z.object({ name: z.string() }) }

  test.each([
    ['no auth', { tenancy: {} }, undefined, /give definePanel the app's betterAuth\(\) instance/],
    ['no plugin', { tenancy: {} }, makeAuth(null).auth, /add organization\(\)/],
    [
      'switch() without tenants()',
      { tenancy: { switch: () => {} } },
      makeAuth().auth,
      /leave out current\(\) and switch/,
    ],
    [
      'a create page Better Auth refuses',
      { tenancy: { register } },
      makeAuth({ allowUserToCreateOrganization: false }).auth,
      /refuses it: leave one out/,
    ],
    [
      'a form Better Auth can be posted to around',
      { tenancy: { register } },
      makeAuth({}, []).auth,
      /still answers \/organization\/create over HTTP/,
    ],
  ])('%s', (_, more, auth, said) => {
    expect(at(more, auth)).toThrow(said)
    expect(at(more, auth)).toThrow(/^\[press\]/)
  })
})

describe('how the visitor signed in last', () => {
  test("is Better Auth's lastLoginMethod(), in the panel's words", async () => {
    const setup = setUp()
    const ways = fromBetterAuth(setup.auth, {})
    const ada = await signedUp(setup, 'ada')
    const last = async (cookie: string) => (await as(cookie, async () => (await ways.lastUsed!()) as unknown)).outcome

    expect(await last('')).toEqual({ value: null })
    expect(await last(ada)).toEqual({ value: 'password' })
    expect(await last('better-auth.last_used_login_method=google')).toEqual({ value: 'google' })
  })
})

describe("press's own limits", () => {
  const signIn = (email: string, ip: string) => ({ kind: 'sign-in' as const, email, ip })

  test('five guesses a minute from one place; signing in clears them', async () => {
    const limit = builtInLimit()
    const guess = signIn('ada@press.test', '203.0.113.1')

    for (let n = 0; n < 5; n++) expect(await limit.attempt(guess)).toBe(0)
    expect(await limit.attempt(guess)).toBeWithin(1, 61)
    expect(await limit.attempt(signIn('bob@press.test', '203.0.113.1'))).toBe(0)

    await limit.succeeded!(guess)
    expect(await limit.attempt(guess)).toBe(0)
  })

  test('twenty at one account from anywhere', async () => {
    const limit = builtInLimit()

    for (let n = 0; n < 20; n++) expect(await limit.attempt(signIn('ada@press.test', `203.0.113.${n}`))).toBe(0)
    expect(await limit.attempt(signIn('ada@press.test', '203.0.113.99'))).toBeGreaterThan(60)
  })

  test('a store counts for every server that shares it', async () => {
    const counts = new Map<string, number>()
    const store = {
      increment: async (key: string, windowMs: number) => {
        counts.set(key, (counts.get(key) ?? 0) + 1)

        return { count: counts.get(key)!, resetAt: new Date(Date.now() + windowMs) }
      },
      reset: async (key: string) => void counts.delete(key),
    }
    const [one, two] = [builtInLimit(store), builtInLimit(store)]
    const asked = { kind: 'register' as const, email: 'ada@press.test', ip: '203.0.113.1' }

    for (const each of [one, two, one]) expect(await each.attempt(asked)).toBe(0)
    expect(await two.attempt(asked)).toBeGreaterThan(0)
    expect([...counts.keys()].every((key) => key.startsWith('press:'))).toBe(true)
  })

  test('an IPv6 visitor is their /64', () => {
    expect(visitorKey('2001:db8:1:2:aaaa::1')).toBe(visitorKey('2001:0db8:1:2:bbbb:cccc:dddd:eeee'))
    expect(visitorKey('2001:db8:1:3::1')).not.toBe(visitorKey('2001:db8:1:2::1'))
    expect(visitorKey('::ffff:203.0.113.1')).toBe('203.0.113.1')
    expect(visitorKey(null)).toBe('unknown')
  })
})
