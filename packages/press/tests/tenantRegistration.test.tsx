// A tenant created from the panel, and the current one's settings edited.
// Each restriction is tested where it is enforced: the page, the switcher's
// link, and the action posted directly - a hidden button is not a guard.

import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { isRedirectSignal } from '@rsc-kit/core/redirect'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { withRevalidation } from '@rsc-kit/core/revalidate'
import { registerTenant, updateTenant } from './acting'
import { definePanel } from '../src/admin/panel'
import type { Tenancy } from '../src/admin/registry'
import type { FormProps, TenantSwitcherProps } from '../src/admin/theme'
import { theme } from './theme'
import type { Tenant } from '../src/resource'

const acme: Tenant = { id: 'acme', name: 'Acme' }
const globex: Tenant = { id: 'globex', name: 'Globex' }
const initech: Tenant = { id: 'initech', name: 'Initech' }

const teamForm = z.object({ name: z.string().min(2) })

type Answer = boolean | Promise<boolean>
type Options = {
  mode?: 'switch' | 'param'
  theirs?: Tenant[]
  current?: Tenant | null
  panelAllows?: boolean
  register?: false | (() => Answer)
  profile?: false | ((tenant: Tenant) => Answer)
}

let paths = 0

/**
 * A panel with tenants, whose registration and profile are on unless said,
 * recording what each was asked to do. `theirs` are the visitor's tenants;
 * in switch mode `current` is the one their session names.
 */
function setUp(options: Options = {}) {
  const n = ++paths
  const theirs = [...(options.theirs ?? [acme, globex])]
  const created: Record<string, unknown>[] = []
  const updated: { tenant: string; values: Record<string, unknown> }[] = []
  const switched: string[] = []
  const names = new Map<string, string>()
  const param = options.mode === 'param'
  const path = param ? `/[team]/r${n}` : `/r${n}`
  const registerPath = `/teams${n}/new`
  const tenancy = {
    tenants: () => theirs,
    ...(param
      ? { param: 'team' }
      : {
          current: () => (options.current === undefined ? (theirs[0] ?? null) : options.current),
          switch: (id: string) => void switched.push(id),
        }),
    ...(options.register === false
      ? {}
      : {
          register: {
            path: registerPath,
            form: teamForm,
            create: (values: Record<string, unknown>) => {
              created.push(values)
              const tenant = { id: String(values.name).toLowerCase(), name: String(values.name) }
              theirs.push(tenant)
              return tenant
            },
            ...(options.register ? { authorize: options.register } : {}),
          },
        }),
    ...(options.profile === false
      ? {}
      : {
          profile: {
            form: teamForm,
            values: (tenant: Tenant) => ({ name: names.get(tenant.id) ?? tenant.name }),
            update: (tenant: Tenant, values: Record<string, unknown>) => {
              updated.push({ tenant: tenant.id, values })
              names.set(tenant.id, String(values.name))
            },
            ...(options.profile ? { authorize: options.profile } : {}),
          },
        }),
  } as Tenancy

  const panel = definePanel({
    theme,
    path,
    resources: [],
    authorize: () => options.panelAllows ?? true,
    tenancy,
  })

  /** The panel's url for a team, in either mode. */
  const base = (team = 'acme') => (param ? `/${team}/r${n}` : `/r${n}`)

  return { panel, created, updated, switched, path, base, registerPath }
}

const named = (name: string) => {
  const form = new FormData()

  form.set('name', name)

  return form
}

/** A page's url read in a request, the way the engine renders it. */
const visit = <T,>(url: string, run: () => Promise<T>) =>
  withRequest(new Request(`http://panel.test${url}`), () => withCache(run))

type Outcome = { to: string } | { notFound: true } | { refused: string } | { errors: Record<string, string[]> } | null

/** What came of it: a redirect, a 404, a refusal, field errors, or nothing. */
async function outcomeOf(run: () => Promise<unknown>): Promise<Outcome> {
  try {
    await run()

    return null
  } catch (error) {
    if (isRedirectSignal(error)) return { to: (error as { location: string }).location }
    if (isNotFoundSignal(error)) return { notFound: true }
    if (error instanceof Error && 'errors' in error)
      return { errors: (error as { errors: Record<string, string[]> }).errors }

    return { refused: error instanceof Error ? error.message : String(error) }
  }
}

/** An action posted directly, as anyone may, with no page in front of it. */
const post = (run: () => Promise<unknown>) =>
  withRequest(new Request('http://panel.test/x', { method: 'POST' }), () =>
    withRevalidation(() => withResponseDraft(() => withCache(() => outcomeOf(run)))),
  )

/** Into a Suspense boundary to the component the panel drew there, and call it. */
async function body(element: ReactElement, name: string): Promise<unknown> {
  let found: ReactElement = element

  while (typeof found.type !== 'function' || (found.type as { name?: string }).name !== name) {
    found = (found.props as { children: ReactElement }).children
  }

  return (found.type as (props: unknown) => Promise<unknown>)(found.props)
}

/** The form a page drew, under its heading. */
async function formOf(page: Promise<unknown>): Promise<FormProps> {
  let drawn = (await page) as ReactElement<{ children: ReactElement }>

  // Under a heading, or alone where the page around it is drawn before the request is read.
  if (drawn.type === theme.Page) drawn = drawn.props.children as ReactElement<{ children: ReactElement }>

  return (drawn as unknown as ReactElement<FormProps>).props
}

const registrationPage = (setup: ReturnType<typeof setUp>, url = setup.registerPath) =>
  visit(url, () =>
    formOf(body((setup.panel.RegisterTenant as (props: unknown) => ReactElement)({}), 'RegisterTenantBody')),
  )

const profilePage = (setup: ReturnType<typeof setUp>, team = 'acme') =>
  visit(`${setup.base(team)}/tenant`, () =>
    formOf(
      body(
        (setup.panel.TenantProfile as (props: unknown) => ReactElement)({ params: Promise.resolve({ team }) }),
        'TenantProfileBody',
      ),
    ),
  )

/** The switcher's props, as the layout draws it for this team. */
async function switcherAt(setup: ReturnType<typeof setUp>, team = 'acme'): Promise<TenantSwitcherProps> {
  const shell = (setup.panel.Layout as (props: unknown) => ReactElement<{ brand: ReactElement }>)({
    children: null,
    params: Promise.resolve({ team }),
  })
  const drawn = (await visit(setup.base(team), () =>
    body(shell.props.brand, 'Tenants'),
  )) as ReactElement<TenantSwitcherProps>

  return drawn.props
}

const middlewareAt = (setup: ReturnType<typeof setUp>, url: string, team = 'acme') =>
  visit(url, () => outcomeOf(() => setup.panel.middleware({ team })))

const refused = { refused: '[press] not allowed' }

describe('a visitor with no tenants', () => {
  test('is sent to the registration page instead of a 404', async () => {
    const setup = setUp({ theirs: [] })

    expect(await middlewareAt(setup, setup.base())).toEqual({ to: setup.registerPath })
  })

  test('with the tenant in the url, is sent to the registration page too', async () => {
    const setup = setUp({ mode: 'param', theirs: [] })

    expect(await middlewareAt(setup, setup.base('acme'))).toEqual({ to: setup.registerPath })
  })

  test('without tenancy.register, is still a 404', async () => {
    const setup = setUp({ theirs: [], register: false })

    expect(await middlewareAt(setup, setup.base())).toEqual({ notFound: true })
  })

  test('is still a 404, not sent to registration, when register.authorize answers false', async () => {
    const setup = setUp({ theirs: [], register: () => false })

    expect(await middlewareAt(setup, setup.base())).toEqual({ notFound: true })
  })

  test("is a 404, not sent to registration, when the panel's authorize turns them away", async () => {
    const setup = setUp({ theirs: [], panelAllows: false })

    expect(await middlewareAt(setup, setup.base())).toEqual({ notFound: true })
  })

  test('with tenants but at one not theirs, is a 404, not sent to registration', async () => {
    const setup = setUp({ current: initech })

    expect(await middlewareAt(setup, setup.base())).toEqual({ notFound: true })
  })
})

describe('registering a tenant', () => {
  test('the page draws the form, posting to the registration action', async () => {
    const setup = setUp({ theirs: [] })
    const form = await registrationPage(setup)

    expect(form.fields.map((field) => field.name)).toEqual(['name'])
    expect(form.record).toBeNull()
    expect(form.cancel).toBe('/')
  })

  test('the switcher offers New team when the registration allows', async () => {
    const setup = setUp()

    expect((await switcherAt(setup)).register).toEqual({ href: setup.registerPath, label: 'New team' })
  })

  test('create runs the schema first: a refused form never reaches create()', async () => {
    const setup = setUp({ theirs: [] })

    expect(await post(() => registerTenant(setup.registerPath, named('x')))).toEqual({
      errors: { name: [expect.any(String)] },
    })
    expect(setup.created).toEqual([])
  })

  test('create switches to the new tenant and lands on the dashboard', async () => {
    const setup = setUp({ theirs: [] })

    expect(await post(() => registerTenant(setup.registerPath, named('Hooli')))).toEqual({ to: setup.base() })
    expect(setup.created).toEqual([{ name: 'Hooli' }])
    expect(setup.switched).toEqual(['hooli'])
  })

  test("with the tenant in the url, create lands on the new tenant's dashboard", async () => {
    const setup = setUp({ mode: 'param', theirs: [] })

    expect(await post(() => registerTenant(setup.registerPath, named('Hooli')))).toEqual({ to: setup.base('hooli') })
    expect(setup.created).toEqual([{ name: 'Hooli' }])
  })

  for (const [why, authorize] of [
    ['register.authorize answers false', () => false],
    ['an async register.authorize answers false', async () => false],
    [
      'register.authorize throws',
      () => {
        throw new Error('no plan')
      },
    ],
    ['register.authorize answers something other than true', () => 'yes' as unknown as boolean],
  ] as const) {
    describe(`when ${why}`, () => {
      test('the registration page is a 404', async () => {
        const setup = setUp({ register: authorize })

        expect(await outcomeOf(() => registrationPage(setup))).toEqual({ notFound: true })
      })

      test('the switcher hides New team', async () => {
        const setup = setUp({ register: authorize })

        expect((await switcherAt(setup)).register).toBeUndefined()
      })

      test('the action posted directly is refused, and create() never runs', async () => {
        const setup = setUp({ register: authorize })

        expect(await post(() => registerTenant(setup.registerPath, named('Hooli')))).toEqual(refused)
        expect(setup.created).toEqual([])
        expect(setup.switched).toEqual([])
      })
    })
  }

  test("when the panel's authorize turns them away, the page is a 404 and the action is refused before create()", async () => {
    const setup = setUp({ panelAllows: false })

    expect(await outcomeOf(() => registrationPage(setup))).toEqual({ notFound: true })
    expect(await post(() => registerTenant(setup.registerPath, named('Hooli')))).toEqual(refused)
    expect(setup.created).toEqual([])
  })

  test('without tenancy.register, the page is a 404 and the action is refused', async () => {
    const setup = setUp({ register: false })

    expect(await outcomeOf(() => registrationPage(setup, `/teams${paths}/new`))).toEqual({ notFound: true })
    expect(await post(() => registerTenant(`/teams${paths}/new`, named('Hooli')))).toEqual(refused)
  })

  test('an action bound to a url that is no registration page is refused', async () => {
    setUp()

    expect(await post(() => registerTenant('/elsewhere', named('Hooli')))).toEqual(refused)
  })

  test('its path must be outside the panel, and must not name the tenant', () => {
    const tenancy = (path: string, param?: string) =>
      ({
        tenants: () => [],
        ...(param ? { param } : { current: () => null, switch: () => {} }),
        register: { path, form: teamForm, create: () => acme },
      }) as Tenancy

    expect(() => definePanel({ theme, path: '/v1', resources: [], tenancy: tenancy('/v1/new') })).toThrow(
      'is also a url of the panel at /v1',
    )
    expect(() =>
      definePanel({ theme, path: '/[team]/v2', resources: [], tenancy: tenancy('/[team]/new', 'team') }),
    ).toThrow('names the tenant')
  })
})

describe('a registration path the panel could also reach', () => {
  const tenancy = (path: string) =>
    ({ tenants: () => [], param: 'team', register: { path, form: teamForm, create: () => acme } }) as Tenancy

  test("is refused beside a tenant segment at the same depth: /c1/new would be a team named 'new'", () => {
    expect(() => definePanel({ theme, path: '/c1/[team]', resources: [], tenancy: tenancy('/c1/new') })).toThrow(
      'is also a url of the panel at /c1/[team] with [team] = new',
    )
  })

  test("is refused where a tenant's resource page would be: /teams/admin under /[team]/admin", () => {
    expect(() => definePanel({ theme, path: '/[team]/c2', resources: [], tenancy: tenancy('/teams/c2/new') })).toThrow(
      'with [team] = teams',
    )
  })

  test('is taken under a fixed segment the panel does not start with', () => {
    expect(() =>
      definePanel({ theme, path: '/c3/[team]', resources: [], tenancy: tenancy('/c3-teams/new') }),
    ).not.toThrow()
  })
})

describe('a logo uploaded with a tenant form', () => {
  const png = () => {
    const content = new Uint8Array(10)

    content.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

    return new File([content], 'logo.png', { type: 'image/png' })
  }
  const withLogo = z.object({ name: z.string().min(2), logo: z.url().nullable().optional() })

  function logoPanel(failCreate = false) {
    const kept: string[] = []
    const dropped: string[] = []
    const created: unknown[] = []
    const updated: unknown[] = []
    const storage = {
      async put(file: File) {
        kept.push(file.name)

        return `https://cdn.test/${file.name}`
      },
      async remove(url: string) {
        dropped.push(url)
      },
    }
    const n = ++paths
    let logo: string | null = 'https://cdn.test/old.png'

    definePanel({
      theme,
      path: `/l${n}`,
      resources: [],
      tenancy: {
        tenants: () => [acme],
        current: () => acme,
        switch: () => {},
        register: {
          path: `/l${n}-teams/new`,
          form: withLogo,
          fields: { logo: { type: 'image', storage } },
          create: (values) => {
            if (failCreate) throw new Error('[app] taken')
            created.push(values)
            return { id: 'hooli', name: values.name }
          },
        },
        profile: {
          form: withLogo,
          fields: { logo: { type: 'image', storage } },
          values: () => ({ name: 'Acme', logo }),
          update: (_, values) => {
            updated.push(values)
            if (values.logo !== undefined) logo = values.logo ?? null
          },
        },
      },
    })

    return { n, kept, dropped, created, updated }
  }

  const withFile = (name: string, file?: File) => {
    const form = named(name)

    form.set('logo', file ?? new File([], '', { type: 'application/octet-stream' }))

    return form
  }

  test("register stores it with the field's storage and hands create() its url", async () => {
    const { n, kept, created } = logoPanel()

    expect(await post(() => registerTenant(`/l${n}-teams/new`, withFile('Hooli', png())))).toEqual({ to: `/l${n}` })
    expect(kept).toEqual(['logo.png'])
    expect(created).toEqual([{ name: 'Hooli', logo: 'https://cdn.test/logo.png' }])
  })

  test('a create that fails leaves no file behind', async () => {
    const { n, dropped, created } = logoPanel(true)

    expect(await post(() => registerTenant(`/l${n}-teams/new`, withFile('Hooli', png())))).toEqual({
      refused: '[app] taken',
    })
    expect(created).toEqual([])
    expect(dropped).toEqual(['https://cdn.test/logo.png'])
  })

  test('the profile replaces it, keeps the one it has, and never saves a url it did not have', async () => {
    const { n, updated } = logoPanel()
    const kept = (name: string, url: string) => {
      const form = named(name)

      form.set('logo', url)

      return form
    }

    expect(await post(() => updateTenant(`/l${n}`, withFile('Acme', png())))).toEqual({ to: `/l${n}/tenant` })
    expect(await post(() => updateTenant(`/l${n}`, kept('Acme Corp', 'https://cdn.test/logo.png')))).toEqual({
      to: `/l${n}/tenant`,
    })
    expect(await post(() => updateTenant(`/l${n}`, kept('Acme Corp', 'https://evil.test/x.png')))).toEqual({
      to: `/l${n}/tenant`,
    })
    expect(updated).toEqual([
      { name: 'Acme', logo: 'https://cdn.test/logo.png' },
      { name: 'Acme Corp', logo: 'https://cdn.test/logo.png' },
      { name: 'Acme Corp', logo: null },
    ])
  })

  test('a field whose storage presigns, uploading from the browser, is refused at definePanel', () => {
    expect(() =>
      definePanel({
        theme,
        path: '/l-presign',
        resources: [],
        tenancy: {
          tenants: () => [],
          current: () => null,
          switch: () => {},
          profile: {
            form: withLogo,
            fields: {
              logo: { type: 'image', storage: { presign: async () => ({ url: '' }), claim: async () => '' } as never },
            },
            values: () => ({}),
            update: () => {},
          },
        },
      }),
    ).toThrow('give its storage put')
  })
})

describe('tenant forms are typed from their schema', () => {
  test('create, values and update see the fields the schema has, and no others', () => {
    definePanel({
      theme,
      path: '/typed',
      resources: [],
      tenancy: {
        tenants: () => [],
        current: () => null,
        switch: () => {},
        register: {
          path: '/typed-teams/new',
          form: teamForm,
          create: (values) => {
            const name: string = values.name
            // @ts-expect-error a field the schema does not have
            void values.nmae

            return { id: name, name }
          },
        },
        profile: {
          form: z.object({ name: z.string(), seats: z.number() }),
          // @ts-expect-error seats is a number
          values: () => ({ seats: 'ten' }),
          update: (_, values) => {
            const seats: number = values.seats

            void seats
          },
        },
      },
    })
  })
})

describe("a tenant's profile", () => {
  test("the page draws the current tenant's values; a save updates that tenant and comes back", async () => {
    const setup = setUp()
    const form = await profilePage(setup)

    expect(form.values).toEqual({ name: 'Acme' })
    expect(form.record).toBe('acme')
    expect(await middlewareAt(setup, `${setup.base()}/tenant`)).toBeNull()
    expect(await post(() => updateTenant(setup.base(), named('Acme Corp')))).toEqual({ to: `${setup.base()}/tenant` })
    expect(setup.updated).toEqual([{ tenant: 'acme', values: { name: 'Acme Corp' } }])
    expect((await profilePage(setup)).values).toEqual({ name: 'Acme Corp' })
  })

  test('a save the schema refuses never reaches update()', async () => {
    const setup = setUp()

    expect(await post(() => updateTenant(setup.base(), named('x')))).toEqual({ errors: { name: [expect.any(String)] } })
    expect(setup.updated).toEqual([])
  })

  test('the switcher links to it when the profile allows', async () => {
    const setup = setUp()

    expect((await switcherAt(setup)).profile).toEqual({ href: `${setup.base()}/tenant`, label: 'Team settings' })
  })

  test('profile.authorize is asked with the current tenant', async () => {
    const asked: string[] = []
    const setup = setUp({ current: globex, profile: (tenant) => (asked.push(tenant.id), true) })

    await profilePage(setup)
    expect(asked).toContain('globex')
  })

  for (const [why, authorize] of [
    ['profile.authorize answers false', () => false],
    ['an async profile.authorize answers false', async () => false],
    [
      'profile.authorize throws',
      () => {
        throw new Error('owners only')
      },
    ],
  ] as const) {
    describe(`when ${why}`, () => {
      test('the page is a 404, from the middleware and the page', async () => {
        const setup = setUp({ profile: authorize })

        expect(await middlewareAt(setup, `${setup.base()}/tenant`)).toEqual({ notFound: true })
        expect(await outcomeOf(() => profilePage(setup))).toEqual({ notFound: true })
      })

      test('the switcher hides the settings link', async () => {
        const setup = setUp({ profile: authorize })

        expect((await switcherAt(setup)).profile).toBeUndefined()
      })

      test('the update posted directly is refused, and update() never runs', async () => {
        const setup = setUp({ profile: authorize })

        expect(await post(() => updateTenant(setup.base(), named('Acme Corp')))).toEqual(refused)
        expect(setup.updated).toEqual([])
      })
    })
  }

  test("remembered: a current tenant that is not the visitor's cannot be viewed or edited, and update() never runs", async () => {
    const setup = setUp({ current: initech })

    expect(await middlewareAt(setup, `${setup.base()}/tenant`)).toEqual({ notFound: true })
    expect(await outcomeOf(() => profilePage(setup))).toEqual({ notFound: true })
    expect(await post(() => updateTenant(setup.base(), named('Mine now')))).toEqual(refused)
    expect(setup.updated).toEqual([])
  })

  test("in the url: a tenant that is not the visitor's cannot be viewed or edited, and update() never runs", async () => {
    const setup = setUp({ mode: 'param' })

    expect(await middlewareAt(setup, `${setup.base('initech')}/tenant`, 'initech')).toEqual({ notFound: true })
    expect(await outcomeOf(() => profilePage(setup, 'initech'))).toEqual({ notFound: true })
    expect(await post(() => updateTenant(setup.base('initech'), named('Mine now')))).toEqual(refused)
    expect(setup.updated).toEqual([])
    // Their own, at the same panel, is theirs to edit.
    expect(await post(() => updateTenant(setup.base('globex'), named('Globex Inc')))).toEqual({
      to: `${setup.base('globex')}/tenant`,
    })
    expect(setup.updated).toEqual([{ tenant: 'globex', values: { name: 'Globex Inc' } }])
  })

  test("when the panel's authorize turns them away, the update is refused before update()", async () => {
    const setup = setUp({ panelAllows: false })

    expect(await post(() => updateTenant(setup.base(), named('Acme Corp')))).toEqual(refused)
    expect(setup.updated).toEqual([])
  })

  test('without tenancy.profile, the page is a 404 and the update is refused', async () => {
    const setup = setUp({ profile: false })

    expect(await outcomeOf(() => profilePage(setup))).toEqual({ notFound: true })
    expect(await post(() => updateTenant(setup.base(), named('Acme Corp')))).toEqual(refused)
    expect((await switcherAt(setup)).profile).toBeUndefined()
  })

  test('a resource named tenant is refused beside a profile', () => {
    expect(() =>
      definePanel({
        theme,
        path: '/v3',
        resources: [{ name: 'tenant' } as never],
        tenancy: {
          tenants: () => [],
          current: () => null,
          switch: () => {},
          profile: { form: teamForm, values: () => ({}), update: () => {} },
        },
      }),
    ).toThrow('no resource may be named tenant')
  })
})
