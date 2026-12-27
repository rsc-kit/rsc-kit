// The guide "Add a team", step by step, on a panel that already has users: a
// real database made before the organization plugin, migrated under them.

import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { betterAuth } from 'better-auth'
import { isAPIError } from 'better-auth/api'
import { getMigrations } from 'better-auth/db/migration'
import { organization } from 'better-auth/plugins'
import { rscKitCookies } from '@rsc-kit/core/better-auth'
import { cache, withCache } from '@rsc-kit/core/cache'
import { isNotFoundSignal } from '@rsc-kit/core/not-found'
import { headers, withRequest } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { PanelAsk } from '../src/admin/registry'
import type { AdminTheme } from '../src/admin/theme'
import { theme as bare } from './theme'

const base = (database: Database) => ({
  baseURL: 'http://panel.test',
  secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
  database,
  emailAndPassword: { enabled: true },
  disabledPaths: ['/sign-in/email'],
  logger: { disabled: true },
})

const mailed: { id: string; email: string }[] = []

const withTeam = (database: Database) =>
  betterAuth({
    ...base(database),
    plugins: [
      organization({
        allowUserToCreateOrganization: false,
        disableOrganizationDeletion: true,
        sendInvitationEmail: async ({ id, email }) => void mailed.push({ id, email }),
      }),
      rscKitCookies(),
    ],
  })

test('a panel with users becomes a team: nobody signs in again, and only members get in', async () => {
  const database = new Database(':memory:')
  const before = betterAuth({ ...base(database), plugins: [rscKitCookies()] })

  await (await getMigrations(before.options)).runMigrations()

  const account = async (auth: typeof before, name: string) => {
    const { headers: set } = await auth.api.signUpEmail({
      body: { name, email: `${name}@press.test`, password: 'correct-horse-battery' },
      returnHeaders: true,
    })

    return new Headers({
      cookie: set
        .getSetCookie()
        .map((each) => each.split(';')[0])
        .join('; '),
    })
  }
  const ada = await account(before, 'ada')
  const stranger = await account(before, 'stranger')

  // 1. The plugin, and its tables.
  const auth = withTeam(database)
  const migrations = await getMigrations(auth.options)

  expect(migrations.toBeCreated.map(({ table }) => table).sort()).toEqual(['invitation', 'member', 'organization'])
  expect(migrations.toBeAdded.map(({ table, fields }) => [table, Object.keys(fields)])).toEqual([
    ['session', ['activeOrganizationId']],
  ])
  await migrations.runMigrations()

  // 2. The script, run twice.
  const createTeam = async () => {
    const { adapter, internalAdapter } = await auth.$context
    const slug = 'team'
    let team = await adapter.findOne<{ id: string }>({ model: 'organization', where: [{ field: 'slug', value: slug }] })

    for (const email of ['ada@press.test']) {
      const found = await internalAdapter.findUserByEmail(email)

      if (!found) throw new Error(`No user with the email ${email}`)

      const userId = found.user.id

      if (!team) {
        team = await auth.api.createOrganization({ body: { name: 'Acme', slug, userId } })
        continue
      }

      const member = await adapter.findOne({
        model: 'member',
        where: [
          { field: 'organizationId', value: team.id },
          { field: 'userId', value: userId },
        ],
      })

      if (!member) await auth.api.addMember({ body: { organizationId: team.id, userId, role: 'owner' } })
    }
  }

  await createTeam()
  await createTeam()
  expect(database.query('select role from member').all()).toEqual([{ role: 'owner' }])

  // 3. The panel asks for membership.
  const teamRoles = cache(async (slug: string): Promise<string[]> => {
    try {
      const { role } = await auth.api.getActiveMemberRole({
        query: { organizationSlug: slug },
        headers: await headers(),
      })

      return role.split(',')
    } catch (error) {
      if (isAPIError(error) && error.statusCode < 500) return []

      throw error
    }
  })
  const theme: AdminTheme = {
    ...bare,
    SignIn: () => null,
    TwoFactorChallenge: () => null,
    SignUp: () => null,
    PasswordReset: () => null,
    Security: () => null,
    Team: () => null,
    Invitation: () => null,
  }
  const authorize = async (_: unknown, ask?: PanelAsk) => {
    const roles = await teamRoles('team')

    if (roles.includes('owner') || roles.includes('admin')) return true

    return roles.includes('member') && (!ask || ask.operation === 'view')
  }
  const panel = definePanel({
    signInLimit: false,
    theme,
    path: '/admin',
    resources: [],
    auth,
    login: true,
    authorize,
    team: { organization: 'team', invitation: '/invite' },
  })
  const as = <T>(who: Headers, run: () => Promise<T>) =>
    withRequest(new Request('http://panel.test/admin', { headers: who }), () => withCache(run))
  const visit = (who: Headers) =>
    as(who, () =>
      panel.middleware({}).then(
        () => 'in',
        (error) => {
          if (isNotFoundSignal(error)) return 'not found'

          throw error
        },
      ),
    )
  const may = (who: Headers, operation: 'view' | 'update') =>
    as(who, () => authorize({}, { resource: 'products', operation, tenant: null }))

  // The sessions made before the plugin still stand.
  expect(await visit(ada)).toBe('in')
  expect(await visit(stranger)).toBe('not found')

  // 4. Invite, accept.
  const grace = await account(auth as unknown as typeof before, 'grace')

  expect(await visit(grace)).toBe('not found')

  const invite = (who: Headers, email: string) =>
    as(who, async () => {
      const organizationId = (await auth.api.getOrganization({
        query: { organizationSlug: 'team' },
        headers: await headers(),
      }))!.id

      return auth.api.createInvitation({ body: { email, role: 'member', organizationId }, headers: await headers() })
    })

  await expect(invite(stranger, 'stranger@press.test')).rejects.toThrow()
  await invite(ada, 'grace@press.test')
  expect(mailed).toEqual([{ id: expect.any(String), email: 'grace@press.test' }])

  const accept = (who: Headers) => auth.api.acceptInvitation({ body: { invitationId: mailed[0]!.id }, headers: who })

  await expect(accept(stranger)).rejects.toThrow('You are not the recipient of the invitation')
  await accept(grace)
  expect(await visit(grace)).toBe('in')
  expect([await may(grace, 'view'), await may(grace, 'update'), await may(ada, 'update')]).toEqual([true, false, true])

  // Nobody makes an organization of their own, and removing someone is immediate.
  await expect(
    auth.api.createOrganization({ body: { name: 'Mine', slug: 'mine' }, headers: stranger }),
  ).rejects.toThrow()

  const { id: organizationId } = database.query<{ id: string }, []>('select id from organization').get()!

  await auth.api.removeMember({ body: { memberIdOrEmail: 'grace@press.test', organizationId }, headers: ada })
  expect(await visit(grace)).toBe('not found')

  // The last owner stays.
  await expect(auth.api.leaveOrganization({ body: { organizationId }, headers: ada })).rejects.toThrow(/only owner/)

  // 5. Several teams: the ones a visitor is in.
  expect((await auth.api.listOrganizations({ headers: ada })).map(({ slug, name }) => ({ id: slug, name }))).toEqual([
    { id: 'team', name: 'Acme' },
  ])
})
