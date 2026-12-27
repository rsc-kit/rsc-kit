// The team page through a real betterAuth(): who may do what, and that nothing
// named by the page reaches another team.

import { describe, expect, test } from 'bun:test'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { organization } from 'better-auth/plugins'
import { createAccessControl } from 'better-auth/plugins/access'
import { adminAc, defaultStatements, memberAc, ownerAc } from 'better-auth/plugins/organization/access'
import { rscKitCookies } from '@rsc-kit/core/better-auth'
import { withCache } from '@rsc-kit/core/cache'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { memoryStore } from '@rsc-kit/core/rate-limit'
import { isRedirectSignal } from '@rsc-kit/core/redirect'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { withRevalidation } from '@rsc-kit/core/revalidate'
import type { ReactElement } from 'react'
import { definePanel } from '../src/admin/panel'
import type { PanelDefinition } from '../src/admin/panel'
import type { InvitationProps, TeamProps } from '../src/admin/theme'
import {
  acceptInvitation,
  cancelInvitation,
  changeRole,
  declineInvitation,
  inviteMember,
  leaveTeam,
  removeMember,
  resendInvitation,
  useAnotherAccount,
} from '../src/auth/team-actions'
import { theme as plain } from './theme'

type Row = Record<string, unknown>

const nothing = () => null
const theme = {
  ...plain,
  Team: () => null,
  Invitation: () => null,
  SignIn: nothing,
  TwoFactorChallenge: nothing,
}

let panels = 0

function setUp(options: { plugin?: Row; definition?: Row; param?: boolean } = {}) {
  const n = ++panels
  const rows: Record<string, Row[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    organization: [],
    member: [],
    invitation: [],
  }
  const mailed: { email: string; id: string }[] = []
  const auth = betterAuth({
    baseURL: 'http://panel.test',
    secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
    database: memoryAdapter(rows),
    emailAndPassword: { enabled: true },
    disabledPaths: ['/sign-in/email', '/sign-up/email'],
    logger: { disabled: true },
    plugins: [
      organization({
        sendInvitationEmail: async ({ id, email }: { id: string; email: string }) => void mailed.push({ id, email }),
        ...options.plugin,
      } as never),
      rscKitCookies(),
    ],
  })
  const path = options.param ? `/[team]/t${n}` : `/t${n}`
  const panel = definePanel({
    signInLimit: false,
    theme,
    path,
    resources: [],
    auth,
    login: `/login-t${n}`,
    tenancy: options.param ? { param: 'team' } : {},
    team: { invitation: `/invite-t${n}` },
    ...options.definition,
  } as PanelDefinition)

  return { auth, rows, mailed, panel, path, invitation: `/invite-t${n}` }
}

type Setup = ReturnType<typeof setUp>
type Outcome = {
  to?: string
  notFound?: true
  errors?: Record<string, string[]>
  refused?: string
  value?: unknown
}

/** One request by this visitor: what it answered, and the cookies the browser has after it. */
async function as(cookie: string, run: () => Promise<unknown>): Promise<{ outcome: Outcome; cookie: string }> {
  return withRequest(new Request('http://panel.test/x', { method: 'POST', headers: { cookie } }), () =>
    withRevalidation(() =>
      withResponseDraft(async ({ taken }) => {
        let outcome: Outcome

        try {
          const value = await withCache(run)
          const answer = value as { validationErrors?: Record<string, string[]>; serverError?: string } | undefined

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

const signedUp = async ({ auth }: Setup, name: string) =>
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

const organizationOf = async (setup: Setup, cookie: string, slug: string) => {
  let id = ''
  const after = await as(cookie, async () => {
    const api = setup.auth.api as unknown as {
      createOrganization(input: unknown): Promise<{ id: string }>
    }

    id = (await api.createOrganization({ body: { name: slug, slug }, headers: new Headers({ cookie }) })).id
  })

  return { id, cookie: after.cookie }
}

/** The url a panel is at for this team. */
const at = (setup: Setup, id: string) => setup.path.replace('[team]', id)

/** Invited, and joined. */
async function joined(setup: Setup, owner: string, name: string, role: string, base = setup.path) {
  const sent = await as(
    owner,
    () => inviteMember(base, form({ email: `${name}@press.test`, role })) as Promise<unknown>,
  )

  expect(sent.outcome).toEqual({ to: `${base}/team` })

  const cookie = await signedUp(setup, name)
  const accepted = await as(cookie, () => acceptInvitation(setup.path, setup.mailed.at(-1)!.id) as Promise<unknown>)

  expect(accepted.outcome.to).toBe(base)

  return accepted.cookie
}

/** What a page hands the theme, found in what its body drew. */
function propsOf<P>(node: unknown, wanted: unknown): P | undefined {
  if (Array.isArray(node)) {
    for (const each of node) {
      const found = propsOf<P>(each, wanted)

      if (found) return found
    }

    return undefined
  }
  if (typeof node !== 'object' || node === null) return undefined

  const { type, props } = node as ReactElement<{ children?: unknown }>

  return type === wanted ? (props as P) : propsOf<P>(props?.children, wanted)
}

async function drawn<P>(page: (props: never) => unknown, params: Row, cookie: string, wanted: unknown) {
  const boundary = page({ params: Promise.resolve(params) } as never) as ReactElement<{ children: ReactElement }>
  const body = boundary.props.children as ReactElement<never>
  let tree: unknown
  const { outcome } = await as(cookie, async () => {
    tree = await (body.type as (props: unknown) => Promise<unknown>)(body.props)
  })

  return { outcome, props: propsOf<P>(tree, wanted), tree }
}

const teamPage = (setup: Setup, cookie: string, params: Row = {}) =>
  drawn<TeamProps>(setup.panel.Team as never, params, cookie, theme.Team)
const invitationPage = (setup: Setup, cookie: string, id: string) =>
  drawn<InvitationProps>(setup.panel.Invitation as never, { id }, cookie, theme.Invitation)
const headingOf = (tree: unknown) =>
  propsOf<{ title: string; description: string }>(tree, plain.Page) as { title: string; description: string }

const idOf = (setup: Setup, name: string) => {
  const user = setup.rows.user!.find((row) => row.email === `${name}@press.test`)

  return String(setup.rows.member!.find((row) => row.userId === user?.id)?.id)
}
const roleOf = (setup: Setup, name: string) =>
  setup.rows.member!.find((row) => String(row.id) === idOf(setup, name))?.role

async function team(options: Parameters<typeof setUp>[0] = {}) {
  const setup = setUp(options)
  const { id, cookie } = await organizationOf(setup, await signedUp(setup, 'olive'), 'acme')

  return { setup, id, owner: cookie, base: at(setup, id) }
}

describe('inviting', () => {
  test('someone is mailed a link, signs up, accepts, and is in the panel with the role given', async () => {
    const { setup, owner } = await team()
    const amy = await joined(setup, owner, 'amy', 'admin')

    expect(roleOf(setup, 'amy')).toBe('admin')
    expect((await teamPage(setup, amy)).props!.members.map(({ name, you }) => [name, you])).toEqual([
      ['olive', false],
      ['amy', true],
    ])
  })

  test('at a url that names the team, accepting lands in that team', async () => {
    const { setup, owner, base } = await team({ param: true })

    await joined(setup, owner, 'amy', 'member', base)
  })

  test('a bad address, a role that is not one, and one in the team or invited already are said under the field', async () => {
    const { setup, owner } = await team()
    const invite = async (email: string, role: string) =>
      (await as(owner, () => inviteMember(setup.path, form({ email, role })) as Promise<unknown>)).outcome.errors

    expect(await invite('', 'member')).toHaveProperty('email')
    expect(await invite('no-address', 'member')).toHaveProperty('email')
    expect(await invite('amy@press.test', 'superuser')).toHaveProperty('role')
    expect(await invite('olive@press.test', 'member')).toEqual({ email: ['They are in the team already.'] })
    expect(await invite('Amy@press.test', 'member')).toBeUndefined()
    expect(await invite('amy@press.test', 'member')).toEqual({ email: ['They are invited already. Resend it below.'] })
  })

  test('a member who may not invite is refused, and is drawn no form', async () => {
    const { setup, owner } = await team()
    const amy = await joined(setup, owner, 'amy', 'member')
    const { outcome } = await as(
      amy,
      () => inviteMember(setup.path, form({ email: 'bo@press.test', role: 'member' })) as Promise<unknown>,
    )
    const { props } = await teamPage(setup, amy)

    expect(outcome.refused).toBeDefined()
    expect(setup.mailed).toHaveLength(1)
    expect(props!.invite).toBeUndefined()
    expect(props!.invitations).toBeUndefined()
    expect(props!.members.some(({ change, remove }) => change || remove)).toBe(false)
  })

  test('an admin may not make an owner', async () => {
    const { setup, owner } = await team()
    const amy = await joined(setup, owner, 'amy', 'admin')
    const { outcome } = await as(
      amy,
      () => inviteMember(setup.path, form({ email: 'bo@press.test', role: 'owner' })) as Promise<unknown>,
    )

    expect(outcome.errors).toHaveProperty('role')
    expect((await teamPage(setup, amy)).props!.roles.map(({ value }) => value)).toEqual(['admin', 'member'])
  })

  test('one address is mailed only so often', async () => {
    const { setup, owner } = await team({ definition: { signInLimit: { store: memoryStore() } } })

    await as(
      owner,
      () => inviteMember(setup.path, form({ email: 'amy@press.test', role: 'member' })) as Promise<unknown>,
    )

    const id = setup.mailed[0]!.id
    const again = async () => (await as(owner, () => resendInvitation(setup.path, id) as Promise<unknown>)).outcome

    expect(await again()).toHaveProperty('to')
    expect(await again()).toHaveProperty('to')
    expect((await again()).refused).toContain('Too many')
    expect(setup.mailed).toHaveLength(3)
  })
})

describe('an invitation waiting', () => {
  test('is listed with its link, resent with its role, and cancelled', async () => {
    const { setup, owner } = await team()

    await as(
      owner,
      () => inviteMember(setup.path, form({ email: 'amy@press.test', role: 'admin' })) as Promise<unknown>,
    )

    const { props } = await teamPage(setup, owner)
    const [only] = props!.invitations!

    expect(only).toMatchObject({ email: 'amy@press.test', role: 'Admin', expired: false })
    expect(only!.href).toBe(`${setup.invitation}/${setup.mailed[0]!.id}`)

    await as(owner, () => resendInvitation(setup.path, only!.id) as Promise<unknown>)
    expect(setup.mailed).toHaveLength(2)
    expect((await teamPage(setup, owner)).props!.invitations!.map(({ role }) => role)).toEqual(['Admin'])

    await as(owner, () => cancelInvitation(setup.path, only!.id) as Promise<unknown>)
    expect((await teamPage(setup, owner)).props!.invitations).toEqual([])
  })

  test('one that expired is still listed, and sending it again makes one that is open', async () => {
    const { setup, owner } = await team()

    await as(
      owner,
      () => inviteMember(setup.path, form({ email: 'amy@press.test', role: 'admin' })) as Promise<unknown>,
    )
    setup.rows.invitation![0]!.expiresAt = new Date(Date.now() - 1000)

    const { props } = await teamPage(setup, owner)

    expect(props!.invitations!.map(({ expired }) => expired)).toEqual([true])

    await as(owner, () => resendInvitation(setup.path, props!.invitations![0]!.id) as Promise<unknown>)

    expect((await teamPage(setup, owner)).props!.invitations!.map(({ expired }) => expired)).toEqual([false])
  })
})

describe('opening an invitation', () => {
  async function sent() {
    const made = await team()

    await as(
      made.owner,
      () => inviteMember(made.setup.path, form({ email: 'amy@press.test', role: 'member' })) as Promise<unknown>,
    )

    return { ...made, id: made.setup.mailed[0]!.id }
  }

  test('says whose it is and accepts nothing until asked to', async () => {
    const { setup, id } = await sent()
    const { props, tree } = await invitationPage(setup, await signedUp(setup, 'amy'), id)

    expect(headingOf(tree).title).toBe('Join acme')
    expect(headingOf(tree).description).toContain('olive@press.test')
    expect(props!.accept).toBeDefined()
    expect(setup.rows.member).toHaveLength(1)
  })

  test('someone else is told so, may switch account, and cannot accept it', async () => {
    const { setup, id } = await sent()
    const bo = await signedUp(setup, 'bo')
    const { props, tree } = await invitationPage(setup, bo, id)

    expect(headingOf(tree).title).toBe('This invitation is for someone else')
    expect(props!.accept).toBeUndefined()
    expect((await as(bo, () => acceptInvitation(setup.path, id) as Promise<unknown>)).outcome.refused).toBeDefined()
    expect(setup.rows.member).toHaveLength(1)

    const left = await as(bo, () => useAnotherAccount(setup.path, id) as Promise<unknown>)

    expect(left.outcome.to).toContain(encodeURIComponent(`${setup.invitation}/${id}`))
  })

  test('one accepted, cancelled or made up is no longer open', async () => {
    const { setup, owner, id } = await sent()
    const amy = await signedUp(setup, 'amy')

    expect(headingOf((await invitationPage(setup, amy, 'made-up')).tree).title).toContain('no longer open')
    await as(owner, () => cancelInvitation(setup.path, id) as Promise<unknown>)
    expect(headingOf((await invitationPage(setup, amy, id)).tree).title).toContain('no longer open')
    expect((await as(amy, () => acceptInvitation(setup.path, id) as Promise<unknown>)).outcome.refused).toContain(
      'no longer open',
    )
  })

  test('declined, it is answered', async () => {
    const { setup, owner, id } = await sent()
    const amy = await signedUp(setup, 'amy')

    expect((await as(amy, () => declineInvitation(setup.path, id) as Promise<unknown>)).outcome.to).toBe('/')
    expect((await teamPage(setup, owner)).props!.invitations).toEqual([])
  })

  test('signed out, accepting goes to sign in and back', async () => {
    const { setup, id } = await sent()
    const { outcome } = await as('', () => acceptInvitation(setup.path, id) as Promise<unknown>)

    expect(outcome.to).toBe(`/login-t${panels}?to=${encodeURIComponent(`${setup.invitation}/${id}`)}`)
  })
})

describe('roles, removing and leaving', () => {
  test('an owner changes a role and removes; an admin may do neither to an owner', async () => {
    const { setup, owner } = await team()
    const amy = await joined(setup, owner, 'amy', 'admin')

    const admin = (await teamPage(setup, amy)).props!.members.find(({ name }) => name === 'olive')!
    expect([admin.change, admin.remove]).toEqual([false, false])

    const refused = [
      await as(amy, () => changeRole(setup.path, idOf(setup, 'olive'), 'member') as Promise<unknown>),
      await as(amy, () => changeRole(setup.path, idOf(setup, 'amy'), 'owner') as Promise<unknown>),
      await as(amy, () => removeMember(setup.path, idOf(setup, 'olive')) as Promise<unknown>),
    ]

    expect(refused.every(({ outcome }) => outcome.refused !== undefined)).toBe(true)
    expect(roleOf(setup, 'olive')).toBe('owner')
    expect(roleOf(setup, 'amy')).toBe('admin')

    await as(owner, () => changeRole(setup.path, idOf(setup, 'amy'), 'member') as Promise<unknown>)
    expect(roleOf(setup, 'amy')).toBe('member')

    await as(owner, () => removeMember(setup.path, idOf(setup, 'amy')) as Promise<unknown>)
    expect(setup.rows.member).toHaveLength(1)
    expect((await teamPage(setup, amy)).outcome.notFound).toBe(true)
  })

  test('a member leaves; the only owner may not, and is not offered it', async () => {
    const { setup, owner } = await team()
    const amy = await joined(setup, owner, 'amy', 'member')

    expect((await teamPage(setup, owner)).props!.leave).toBeUndefined()
    expect((await teamPage(setup, amy)).props!.leave).toBeDefined()
    expect((await as(owner, () => leaveTeam(setup.path) as Promise<unknown>)).outcome.refused).toContain(
      'needs an owner',
    )
    expect((await as(amy, () => leaveTeam(setup.path) as Promise<unknown>)).outcome.to).toBe('/')
    expect(setup.rows.member).toHaveLength(1)
  })

  test("the app's own roles are the ones offered, by the names it gives them", async () => {
    const access = createAccessControl({ ...defaultStatements, invoice: ['read'] })
    const { setup, owner } = await team({
      plugin: {
        ac: access,
        roles: {
          owner: access.newRole(ownerAc.statements),
          admin: access.newRole(adminAc.statements),
          'read-only': access.newRole(memberAc.statements),
          billing: access.newRole({ invoice: ['read'] }),
        },
      },
      definition: { team: { invitation: '/invite-roles', roles: { billing: 'Billing only' } } },
    })

    expect((await teamPage(setup, owner)).props!.roles.map(({ label }) => label)).toEqual([
      'Owner',
      'Admin',
      'Read only',
      'Billing only',
    ])
    await as(
      owner,
      () => inviteMember(setup.path, form({ email: 'amy@press.test', role: 'billing' })) as Promise<unknown>,
    )
    expect(setup.rows.invitation![0]!.role).toBe('billing')
  })
})

describe('another team', () => {
  test("nothing named by the page reaches one: its members and invitations are not this team's", async () => {
    const { setup, owner } = await team()
    const rival = await organizationOf(setup, await signedUp(setup, 'rita'), 'rival')
    const inRival = async (run: () => Promise<unknown>) => (await as(rival.cookie, run)).outcome

    await as(
      rival.cookie,
      () => inviteMember(setup.path, form({ email: 'sam@press.test', role: 'member' })) as Promise<unknown>,
    )

    const invitation = setup.mailed.at(-1)!.id
    const rita = idOf(setup, 'rita')
    const tried = [
      await as(owner, () => cancelInvitation(setup.path, invitation) as Promise<unknown>),
      await as(owner, () => resendInvitation(setup.path, invitation) as Promise<unknown>),
      await as(owner, () => removeMember(setup.path, rita) as Promise<unknown>),
      await as(owner, () => changeRole(setup.path, rita, 'member') as Promise<unknown>),
    ]

    expect(tried.every(({ outcome }) => outcome.refused !== undefined)).toBe(true)
    expect(roleOf(setup, 'rita')).toBe('owner')
    expect(setup.rows.invitation![0]!.status).toBe('pending')
    expect((await inRival(() => cancelInvitation(setup.path, invitation) as Promise<unknown>)).to).toBeDefined()
  })

  test("a url naming someone else's team is refused", async () => {
    const { setup, base } = await team({ param: true })
    const rival = await organizationOf(setup, await signedUp(setup, 'rita'), 'rival')

    expect((await teamPage(setup, rival.cookie, { team: base.split('/')[1] })).outcome.notFound).toBe(true)
    expect((await as(rival.cookie, () => leaveTeam(base) as Promise<unknown>)).outcome.refused).toBeDefined()
    expect(
      (
        await as(
          rival.cookie,
          () => inviteMember(base, form({ email: 'x@press.test', role: 'member' })) as Promise<unknown>,
        )
      ).outcome.refused,
    ).toBeDefined()
  })
})

describe('a panel for one team, with no tenancy', () => {
  test('is the organization by its slug, and nobody outside it sees the page', async () => {
    const { setup, owner } = await team({
      definition: { tenancy: undefined, team: { invitation: '/invite-one', organization: 'acme' } },
    })
    const stranger = await signedUp(setup, 'sid')

    expect((await teamPage(setup, owner)).props!.members).toHaveLength(1)
    expect((await teamPage(setup, stranger)).outcome.notFound).toBe(true)
  })
})

describe('what definePanel refuses', () => {
  const refuses = (definition: Row, plugin?: Row) => () => setUp({ definition, ...(plugin ? { plugin } : {}) })

  test('a team with nobody to ask, no page for invitations, or one behind the guard', () => {
    expect(refuses({ tenancy: undefined })).toThrow('team.organization, the slug')
    expect(refuses({ team: { invitation: '/invite', organization: 'acme' } })).toThrow('no tenancy')
    expect(refuses({ team: {} })).toThrow('team.invitation')
    expect(refuses({ team: { invitation: '/invite/[id]' } })).toThrow('without its [id]')
    expect(refuses({ team: { invitation: `/t${panels + 1}/invite` } })).toThrow('mount it outside')
    expect(refuses({ auth: undefined, login: undefined, signInLimit: undefined, tenancy: undefined })).toThrow(
      'as auth',
    )
    expect(refuses({ theme: { ...theme, Team: undefined } })).toThrow('draws no team page')
  })
})
