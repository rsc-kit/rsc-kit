/**
 * A panel's team page on Better Auth's organization plugin: who is in the
 * organization, who is invited, and what each may do. Better Auth keeps all of
 * it and asks its own permissions on every call; what is worked out here is
 * only which controls to draw for this visitor.
 */

import type { Messages } from '../admin/messages.js'
import { notAllowed } from '../admin/registry.js'
import type { Tenancy } from '../admin/registry.js'
import type { Tenant } from '../resource.js'
import { callOf, codeOf, sessionOf } from './better-auth.js'
import type { BetterAuthInstance } from './better-auth.js'

export interface TeamOptions {
  /**
   * Where the app mounted panel.Invitation, with no id: '/invite' for
   * src/app/invite/[id]/page.tsx. An invitation's link is this and its id.
   */
  invitation: string
  /** The slug of the one organization, for a panel with no tenancy. With one, it is the current tenant. */
  organization?: string
  /** What a role is called: `{ billing: 'Billing only' }`. Any other is its name, capitalized. */
  roles?: Record<string, string>
}

export interface TeamMember {
  id: string
  userId: string
  name: string
  email: string
  avatar?: string
  /** As Better Auth keeps it: one role, or several with commas. */
  role: string
}

export interface TeamInvitation {
  id: string
  email: string
  role: string
  expiresAt: Date
}

/** What this visitor may do here, by Better Auth's permissions. */
export interface TeamMay {
  invite: boolean
  cancel: boolean
  change: boolean
  remove: boolean
}

/** An invitation as the person who opened its link may see it. */
export type OpenedInvitation =
  | { state: 'open'; organization: string; role: string; inviter: string }
  /** Sent to another address than the one signed in. */
  | { state: 'other' }
  /** Theirs, once the email is confirmed. */
  | { state: 'unverified' }
  /** Accepted, cancelled, expired, or never there. */
  | { state: 'gone' }

/** Better Auth's no, as the panel's words say it, and the field it is said under. */
export class TeamRefusal extends Error {
  constructor(
    readonly says: keyof Messages,
    readonly field: 'email' | 'role' | null = null,
  ) {
    super(`[press] Better Auth refused: ${says}`)
  }
}

const REFUSED: Record<string, [keyof Messages, ('email' | 'role')?]> = {
  INVALID_EMAIL: ['invalidEmail', 'email'],
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: ['alreadyInTeam', 'email'],
  USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: ['alreadyInvited', 'email'],
  INVITATION_LIMIT_REACHED: ['invitationLimit'],
  ORGANIZATION_MEMBERSHIP_LIMIT_REACHED: ['teamFull'],
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER: ['onlyOwner'],
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER: ['onlyOwner'],
  INVITATION_NOT_FOUND: ['invitationGone'],
  INVITER_IS_NO_LONGER_A_MEMBER_OF_THE_ORGANIZATION: ['invitationGone'],
  YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION: ['invitationOther'],
  EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION: ['invitationUnverified'],
  EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION: ['invitationUnverified'],
}

/** Better Auth's refusals in the panel's words. A permission's is the panel's own no; anything else is thrown as it is. */
async function heard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    const code = codeOf(error)
    const said = code === null ? undefined : REFUSED[code]

    if (said) throw new TeamRefusal(...said)
    if (code?.startsWith('YOU_ARE_NOT_ALLOWED_TO_')) return notAllowed('[press] not allowed')

    throw error
  }
}

const rolesIn = (role: string): string[] =>
  role
    .split(',')
    .map((each) => each.trim())
    .filter(Boolean)

const capitalized = (role: string) => role.charAt(0).toUpperCase() + role.slice(1).replaceAll(/[-_]/g, ' ')

/** Better Auth lists this many members when it is told no limit of its own. */
const LISTED = 1000

export type Team = ReturnType<typeof teamOf>

export function teamOf(
  given: TeamOptions,
  path: string,
  tenancy: Tenancy | null,
  /** Whether that tenancy is Better Auth's organizations rather than the app's own tenants(). */
  organizations: boolean,
  auth: BetterAuthInstance | null,
) {
  const plugins = (auth?.options as { plugins?: readonly { id?: unknown; options?: Record<string, unknown> }[] })
    ?.plugins
  const plugin = plugins?.find((each) => each.id === 'organization')

  if (!auth || !plugin)
    throw new Error(
      `[press] definePanel's team is a Better Auth organization's members: ` +
        (auth
          ? `add organization() from 'better-auth/plugins' to betterAuth's plugins`
          : `give definePanel the app's betterAuth() instance as auth`),
    )

  if (tenancy && !organizations)
    throw new Error(
      `[press] definePanel's team is the current tenant's, and this tenancy's tenants() are the app's own: leave tenants() out, so tenants are Better Auth's organizations, or draw the page yourself`,
    )
  if (tenancy && given.organization !== undefined)
    throw new Error(
      `[press] definePanel's team.organization is for a panel with no tenancy; with one, the team is the current tenant's`,
    )
  if (!tenancy && !given.organization)
    throw new Error(
      `[press] definePanel's team needs to know whose: team.organization, the slug of the one organization, or tenancy: {} for one a visitor chooses`,
    )

  const { invitation } = given

  if (typeof invitation !== 'string' || !/^(\/[\w-]+)+$/.test(invitation))
    throw new Error(
      `[press] definePanel's team.invitation is where the app mounted panel.Invitation, without its [id]: '/invite' for src/app/invite/[id]/page.tsx; it is ${JSON.stringify(invitation)}`,
    )
  // The panel's guard would stand in front of it, and who is invited is not in yet.
  if (invitation === path || (path !== '/' && invitation.startsWith(`${path}/`)))
    throw new Error(
      `[press] definePanel's team.invitation ${invitation} is inside the panel at ${path}, which someone not in the team yet cannot enter; mount it outside - '/invite', say`,
    )

  const call = callOf(auth)
  const options = plugin.options ?? {}
  const creator = typeof options.creatorRole === 'string' ? options.creatorRole : 'owner'
  const names = options.roles ? Object.keys(options.roles) : ['owner', 'admin', 'member']
  const limit = typeof options.membershipLimit === 'number' ? options.membershipLimit : LISTED

  const owns = (role: string) => rolesIn(role).includes(creator)
  const may = async (organizationId: string, permissions: Record<string, string[]>) =>
    (await call<{ success: boolean }>('hasPermission', { body: { organizationId, permissions } })).success === true
  const theirs = async (): Promise<{ id: string; name: string; slug?: string }[]> =>
    (await call<{ id: string; name: string; slug?: string }[] | null>('listOrganizations')) ?? []

  const members = async (organizationId: string): Promise<{ list: TeamMember[]; total: number }> => {
    const found = await call<{
      members: {
        id: string
        userId: string
        role: string
        user?: { name?: string | null; email?: string | null; image?: string | null }
      }[]
      total: number
    }>('listMembers', { query: { organizationId, limit, sortBy: 'createdAt', sortDirection: 'asc' } })

    return {
      total: found.total,
      list: found.members.map(({ id, userId, role, user }) => ({
        id: String(id),
        userId: String(userId),
        role,
        name: user?.name || user?.email || '',
        email: user?.email ?? '',
        ...(user?.image ? { avatar: user.image } : {}),
      })),
    }
  }

  /** Those not answered yet, the newest for each address; one that has expired is kept, to be sent again. */
  const invitations = async (organizationId: string): Promise<TeamInvitation[]> => {
    const found =
      (await call<{ id: string; email: string; role: string; status: string; expiresAt: Date | string }[] | null>(
        'listInvitations',
        { query: { organizationId } },
      )) ?? []
    const newest = new Map<string, TeamInvitation>()

    for (const { id, email, role, status, expiresAt } of found) {
      if (status !== 'pending') continue

      const each = { id: String(id), email, role, expiresAt: new Date(expiresAt) }
      const other = newest.get(email)

      if (!other || other.expiresAt < each.expiresAt) newest.set(email, each)
    }

    return [...newest.values()].sort((a, b) => a.email.localeCompare(b.email))
  }

  return {
    invitation,
    /** An invitation's link, from the site's root. */
    linkOf: (id: string) => `${invitation}/${encodeURIComponent(id)}`,
    labelOf: (role: string) =>
      rolesIn(role)
        .map((each) => given.roles?.[each] ?? capitalized(each))
        .join(', '),
    owns,
    /** The roles this visitor may give: only an owner makes another. */
    rolesFor: (role: string) => names.filter((name) => name !== creator || owns(role)),
    /** Whose team it is on this visit; null for a visitor who is not in it. */
    organizationOf: async (tenant: Tenant | null): Promise<{ id: string; name: string } | null> => {
      if (tenancy) return tenant && { id: tenant.id, name: tenant.name }

      const found = (await theirs()).find(({ slug }) => slug === given.organization)

      return found ? { id: String(found.id), name: found.name } : null
    },
    /** The visitor's role, asked of Better Auth: they may be past the members listed. */
    ownRole: async (organizationId: string): Promise<string> =>
      (await call<{ role: string }>('getActiveMemberRole', { query: { organizationId } })).role,
    /** The visitor's organizations now, read again after they left one. */
    theirs,
    members,
    invitations,
    userId: async () => ((await sessionOf(auth))?.user as { id?: string } | undefined)?.id ?? '',
    mayOf: async (organizationId: string): Promise<TeamMay> => {
      const [invite, cancel, change, remove] = await Promise.all([
        may(organizationId, { invitation: ['create'] }),
        may(organizationId, { invitation: ['cancel'] }),
        may(organizationId, { member: ['update'] }),
        may(organizationId, { member: ['delete'] }),
      ])

      return { invite, cancel, change, remove }
    },
    invite: (organizationId: string, email: string, role: string, resend = false) =>
      heard(() =>
        call('createInvitation', { body: { organizationId, email, role, ...(resend ? { resend: true } : {}) } }),
      ),
    cancel: (invitationId: string) => heard(() => call('cancelInvitation', { body: { invitationId } })),
    changeRole: (organizationId: string, memberId: string, role: string) =>
      heard(() => call('updateMemberRole', { body: { organizationId, memberId, role } })),
    remove: (organizationId: string, memberId: string) =>
      heard(() => call('removeMember', { body: { organizationId, memberIdOrEmail: memberId } })),
    leave: (organizationId: string) => heard(() => call('leaveOrganization', { body: { organizationId } })),
    accept: async (invitationId: string): Promise<string> => {
      const { member } = await heard(() =>
        call<{ member: { organizationId: string } }>('acceptInvitation', { body: { invitationId } }),
      )

      return String(member.organizationId)
    },
    decline: (invitationId: string) => heard(() => call('rejectInvitation', { body: { invitationId } })),
    opened: async (id: string): Promise<OpenedInvitation> => {
      try {
        const found = await heard(() =>
          call<{ role: string; organizationName: string; inviterEmail: string }>('getInvitation', { query: { id } }),
        )

        return { state: 'open', organization: found.organizationName, role: found.role, inviter: found.inviterEmail }
      } catch (error) {
        if (!(error instanceof TeamRefusal)) throw error
        if (error.says === 'invitationOther') return { state: 'other' }
        if (error.says === 'invitationUnverified') return { state: 'unverified' }

        return { state: 'gone' }
      }
    },
  }
}
