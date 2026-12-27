// The team page, inside the panel, and an invitation's, outside it: who is
// invited has no panel to be in yet, so it is drawn in the theme's Bare frame.

import { Suspense } from 'react'
import type { ReactNode } from 'react'
import { notFound } from '@rsc-kit/core/not-found'
import { connection } from '@rsc-kit/core/request'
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
} from '../auth/team-actions.js'
import type { SignInSetup } from '../auth/contract.js'
import { signedIn } from '../auth/session.js'
import { here } from '../dates.js'
import type { SourceContext } from '../resource.js'
import { format } from './messages.js'
import type { Messages } from './messages.js'
import type { PanelHandle } from './registry.js'
import type { AdminTheme, InvitationProps } from './theme.js'

interface Panel {
  handle: PanelHandle
  theme: AdminTheme
  modeToggle: boolean
  /** Where this visit is: the panel's path, its segments filled. */
  baseOf: (params?: Promise<Record<string, unknown>>) => Promise<string>
  /** The panel's door: its authorize - signed in included - and the tenant. */
  enter: (base: string) => Promise<SourceContext>
  /** The panel's words for a visit at this base. */
  words: (base: string) => Promise<Messages>
  /** To the login page, and back to where they are. */
  toLogin: (auth: SignInSetup, login: string) => Promise<never>
}

type Params = { params?: Promise<Record<string, unknown>> }

export function teamPages({ handle, theme, modeToggle, baseOf, enter, words, toLogin }: Panel) {
  const { team, auth } = handle
  const Bare = theme.Bare ?? (({ children }: { children: ReactNode }) => children)

  async function TeamBody({ params }: Params) {
    const base = await baseOf(params)
    const context = await enter(base)
    const organization = team && (await team.organizationOf(context.tenant))

    if (!team || !organization) notFound()

    const messages = await words(base)
    const [{ list, total }, may, me, mine] = await Promise.all([
      team.members(organization.id),
      team.mayOf(organization.id),
      team.userId(),
      team.ownRole(organization.id),
    ])
    const owners = list.filter(({ role }) => team.owns(role)).length
    const roles = team.rolesFor(mine).map((value) => ({ value, label: team.labelOf(value) }))
    // Better Auth lists them to those who may invite.
    const pending = may.invite ? await team.invitations(organization.id) : []
    const day = new Intl.DateTimeFormat(messages.locale, {
      dateStyle: 'medium',
      timeZone: context.timeZone ?? here(),
    })
    const Team = theme.Team!

    return (
      <theme.Page
        title={messages.team}
        description={format(messages.teamDescription, { team: organization.name })}
        messages={messages}
      >
        <Team
          members={list.map((member) => {
            // An owner is another owner's to change; one's own role is someone else's, or Leave.
            const theirs = member.userId !== me && (!team.owns(member.role) || team.owns(mine))

            return {
              id: member.id,
              name: member.name,
              email: member.email,
              ...(member.avatar ? { avatar: member.avatar } : {}),
              role: { value: member.role, label: team.labelOf(member.role) },
              you: member.userId === me,
              change: theirs && may.change,
              remove: theirs && may.remove,
            }
          })}
          total={total}
          roles={roles}
          changeRole={changeRole.bind(null, base)}
          remove={removeMember.bind(null, base)}
          {...(!(team.owns(mine) && owners === 1)
            ? { leave: { team: organization.name, action: leaveTeam.bind(null, base) } }
            : {})}
          {...(may.invite
            ? {
                invite: inviteMember.bind(null, base),
                invitations: pending.map((each) => ({
                  id: each.id,
                  email: each.email,
                  role: team.labelOf(each.role),
                  href: team.linkOf(each.id),
                  expired: each.expiresAt.getTime() < Date.now(),
                  expires: day.format(each.expiresAt),
                })),
                resend: resendInvitation.bind(null, base),
                ...(may.cancel ? { cancel: cancelInvitation.bind(null, base) } : {}),
              }
            : {})}
          messages={messages}
        />
      </theme.Page>
    )
  }

  async function InvitationBody({ params }: Params) {
    await connection()

    const { id } = (await params) ?? {}

    if (!team || !auth || typeof id !== 'string') notFound()

    const user = await signedIn(auth)

    if (!user) return auth.pages.login ? toLogin(auth, auth.pages.login) : notFound()

    const messages = await handle.messages({})
    const found = await team.opened(id)
    const email = user.email ?? user.name
    const invitation: Pick<InvitationProps, 'accept' | 'decline' | 'another'> =
      found.state === 'open'
        ? {
            accept: acceptInvitation.bind(null, handle.path, id),
            decline: declineInvitation.bind(null, handle.path, id),
          }
        : found.state === 'gone'
          ? {}
          : { another: useAnotherAccount.bind(null, handle.path, id) }
    const [title, description] =
      found.state === 'open'
        ? [
            format(messages.invitationTitle, { team: found.organization }),
            format(messages.invitationDescription, {
              inviter: found.inviter,
              role: team.labelOf(found.role),
              email,
            }),
          ]
        : found.state === 'other'
          ? [messages.invitationOther, format(messages.invitationOtherDescription, { email })]
          : found.state === 'unverified'
            ? [messages.invitationUnverified, format(messages.invitationUnverifiedDescription, { email })]
            : [messages.invitationGone, messages.invitationGoneDescription]
    const Page = theme.SignInPage ?? theme.Page
    const Invitation = theme.Invitation!

    return (
      <Bare modeToggle={modeToggle} messages={messages}>
        <Page title={title} description={description} messages={messages}>
          <Invitation {...invitation} messages={messages} />
        </Page>
      </Bare>
    )
  }

  const waiting = (Body: (props: Params) => Promise<ReactNode>) =>
    function Waiting(props: Params = {}) {
      return (
        <Suspense fallback={<theme.Loading kind="form" />}>
          <Body {...props} />
        </Suspense>
      )
    }

  return { Team: waiting(TeamBody), Invitation: waiting(InvitationBody) }
}
