'use server'

// The team page's actions, and an invitation's. The first are the panel's own:
// its authorize runs on every call, then the organization is this visitor's
// current one, and an id from the page is looked for in it - a member or an
// invitation of another team is not found, whoever asks. Better Auth then asks
// its own permissions. An invitation's are for someone signed in and not in
// the panel yet.

import { fieldErrors, formData, refuse } from '@rsc-kit/core/action'
import { flash } from '@rsc-kit/core/flash'
import { redirect } from '@rsc-kit/core/redirect'
import { revalidate } from '@rsc-kit/core/revalidate'
import { args, pressAction } from '../actionClient.js'
import { format } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'
import { contextOf, notAllowed, panelAt, panelNamed, pathAt } from '../admin/registry.js'
import type { PanelHandle } from '../admin/registry.js'
import type { SignInSetup } from './contract.js'
import { limited } from './limited.js'
import { signedIn, withTo } from './session.js'
import { TeamRefusal } from './team.js'

const teaming = pressAction.use(async ({ args: bound, next }) => {
  const at = (bound as unknown[] | undefined)?.[0]

  if (typeof at !== 'string') notAllowed('[press] not allowed')

  const panel = panelAt(at)
  const { team, auth } = panel

  if (!team || !auth || !(await panel.authorize(panel.params))) notAllowed('[press] not allowed')

  const context = await contextOf(panel)
  const organization = context && (await team.organizationOf(context.tenant))

  if (!organization) notAllowed('[press] not allowed')

  return next({
    ctx: { panel: { ...panel, auth }, team, organization, messages: await panel.messages(panel.params) },
  })
})

/** Better Auth's no, under its field or over the form. */
async function saying<T>(messages: Messages, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!(error instanceof TeamRefusal)) throw error
    if (error.field) return fieldErrors({ [error.field]: messages[error.says] })

    return refuse(messages[error.says])
  }
}

const text = (form: FormData, name: string): string => {
  const value = form.get(name)

  return typeof value === 'string' ? value.trim() : ''
}

/** The page again, the members and the switcher as they now are. */
function shown(at: string): never {
  revalidate('all' as never)
  redirect(`${at}/team` as never)
}

export const inviteMember = teaming
  .args(args('string'))
  .input(formData)
  .handler(async ({ args: [at], input: form, ctx: { panel, team, organization, messages } }) => {
    const email = text(form, 'email').toLowerCase()
    const role = text(form, 'role')

    if (!email) fieldErrors({ email: messages.invalidEmail })

    // Better Auth takes its own three beside the app's roles, and one the app
    // did not define can do nothing.
    if (!team.rolesFor(await team.ownRole(organization.id)).includes(role)) fieldErrors({ role: messages.chooseRole })

    await limited(panel, { kind: 'invite', email }, async () => messages)
    await saying(messages, () => team.invite(organization.id, email, role))
    await flash(format(messages.invitationSent, { email }))
    shown(at)
  })

export const resendInvitation = teaming
  .args(args('string', 'string'))
  .handler(async ({ args: [at, id], ctx: { panel, team, organization, messages } }) => {
    const found = (await team.invitations(organization.id)).find((each) => each.id === id)

    if (!found) refuse(messages.invitationGone)

    await limited(panel, { kind: 'invite', email: found.email }, async () => messages)
    await saying(messages, () => team.invite(organization.id, found.email, found.role, true))
    await flash(format(messages.invitationSent, { email: found.email }))
    shown(at)
  })

export const cancelInvitation = teaming
  .args(args('string', 'string'))
  .handler(async ({ args: [at, id], ctx: { team, organization, messages } }) => {
    const found = (await team.invitations(organization.id)).find((each) => each.id === id)

    if (!found) refuse(messages.invitationGone)

    await saying(messages, () => team.cancel(id))
    await flash(format(messages.invitationCancelled, { email: found.email }))
    shown(at)
  })

export const changeRole = teaming
  .args(args('string', 'string', 'string'))
  .handler(async ({ args: [at, id, role], ctx: { team, organization, messages } }) => {
    const found = (await team.members(organization.id)).list.find((each) => each.id === id)

    if (!found) refuse(messages.memberGone)
    if (!team.rolesFor(await team.ownRole(organization.id)).includes(role)) refuse(messages.chooseRole)

    await saying(messages, () => team.changeRole(organization.id, id, role))
    await flash(format(messages.roleChanged, { name: found.name, role: team.labelOf(role) }))
    shown(at)
  })

export const removeMember = teaming
  .args(args('string', 'string'))
  .handler(async ({ args: [at, id], ctx: { team, organization, messages } }) => {
    const found = (await team.members(organization.id)).list.find((each) => each.id === id)

    if (!found) refuse(messages.memberGone)

    await saying(messages, () => team.remove(organization.id, id))
    await flash(format(messages.memberRemoved, { name: found.name }))
    shown(at)
  })

/** The visitor out of the team, and into another of theirs, or the site's front page. */
export const leaveTeam = teaming
  .args(args('string'))
  .handler(async ({ ctx: { panel, team, organization, messages } }) => {
    await saying(messages, () => team.leave(organization.id))

    const { tenancy } = panel
    const next = tenancy ? (await team.theirs())[0] : undefined
    const to =
      next &&
      pathAt(
        panel.path,
        tenancy!.param === undefined ? panel.params : { ...panel.params, [tenancy!.param]: String(next.id) },
      )

    await flash(format(messages.teamLeft, { team: organization.name }))
    revalidate('all' as never)
    redirect((to || '/') as never)
  })

// ── An invitation, opened ──────────────────────────────────────────────────

/** Someone signed in, at the invitation page of the panel the first bound argument names. */
const invited = pressAction.public().use(async ({ args: bound, next }) => {
  const path = (bound as unknown[] | undefined)?.[0]
  const panel: PanelHandle | undefined = typeof path === 'string' ? panelNamed(path) : undefined

  if (!panel?.team || !panel.auth) notAllowed('[press] not allowed')

  return next({
    ctx: {
      panel: panel as PanelHandle & { auth: SignInSetup },
      team: panel.team,
      user: await signedIn(panel.auth),
      messages: await panel.messages({}),
    },
  })
})

export const acceptInvitation = invited
  .args(args('string', 'string'))
  .handler(async ({ args: [, id], ctx: { panel, team, user, messages } }) => {
    if (!user) redirect(withTo(panel.auth.pages.login ?? '/', team.linkOf(id)) as never)

    const organizationId = await saying(messages, () => team.accept(id))
    const name = (await team.theirs()).find((each) => String(each.id) === organizationId)?.name ?? ''
    const param = panel.tenancy?.param

    await flash(format(messages.teamJoined, { team: name }))
    revalidate('all' as never)
    redirect((pathAt(panel.path, param === undefined ? {} : { [param]: organizationId }) ?? '/') as never)
  })

export const declineInvitation = invited
  .args(args('string', 'string'))
  .handler(async ({ args: [, id], ctx: { team, user, messages } }) => {
    if (!user) notAllowed('[press] not allowed')

    await saying(messages, () => team.decline(id))
    await flash(messages.invitationDeclined)
    redirect('/' as never)
  })

/** Signed out, and back here once signed in as whom it was sent to. */
export const useAnotherAccount = invited
  .args(args('string', 'string'))
  .handler(async ({ args: [, id], ctx: { panel, team } }) => {
    await panel.signOut?.()
    revalidate('all' as never)
    redirect(withTo(panel.auth.pages.login ?? '/', team.linkOf(id)) as never)
  })
