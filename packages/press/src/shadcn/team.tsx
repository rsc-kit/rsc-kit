'use client'

// The team page and an invitation's, drawn with shadcn/ui.

import { useId, useState } from 'react'
import Form from '@rsc-kit/core/form'
import { Check, Link2, Mail, UserPlus, Users } from 'lucide-react'
import type { InvitationProps, TeamProps } from '../admin/theme.js'
import { format } from '../admin/messages.js'
import type { Messages } from '../admin/messages.js'
import { Refused, TextField } from './auth.js'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './components/ui/alert-dialog.js'
import { Badge } from './components/ui/badge.js'
import { Button } from './components/ui/button.js'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './components/ui/card.js'
import { Field, FieldError, FieldLabel } from './components/ui/field.js'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select.js'
import { refusedIn } from './messages.js'
import { useRun } from './refused.js'
import { UserAvatar } from './user-avatar.js'

type Role = { value: string; label: string }

const nothing = () => {}

/** What is asked before someone is out: who it is, and what is run if yes. */
interface Asked {
  title: string
  description: string
  yes: string
  run: () => Promise<unknown>
}

export function Team(props: TeamProps) {
  const { members, total, roles, changeRole, remove, leave, invite, messages } = props
  const [busy, run] = useRun()
  const [asked, setAsked] = useState<Asked | null>(null)
  // Kept while the dialog closes, so its words do not go before it does.
  const [open, setOpen] = useState(false)
  const ask = (question: Asked) => {
    setAsked(question)
    setOpen(true)
  }

  return (
    <div className="grid items-start gap-6">
      {invite && <InviteCard invite={invite} roles={roles} messages={messages} />}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="size-4" />
            {messages.members}
          </CardTitle>
          {total > members.length && (
            <CardDescription>
              {format(messages.membersShown, { count: String(members.length), total: String(total) })}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent>
          <ul className="divide-y rounded-md border">
            {members.map((member) => (
              <li key={member.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm">
                <UserAvatar user={member} />
                <span className="grid min-w-0 flex-1 basis-40">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">{member.name}</span>
                    {member.you && <Badge variant="secondary">{messages.you}</Badge>}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{member.email}</span>
                </span>
                <span className="flex items-center gap-2">
                  {member.change ? (
                    <RoleSelect
                      label={format(messages.roleOf, { name: member.name })}
                      role={member.role}
                      roles={roles}
                      disabled={busy}
                      onChoose={(role) => run(() => changeRole(member.id, role), nothing)}
                    />
                  ) : (
                    <span className="text-muted-foreground">{member.role.label}</span>
                  )}
                  {member.remove && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      aria-label={format(messages.removeMember, { name: member.name })}
                      onClick={() =>
                        ask({
                          title: format(messages.confirmRemoveMember, { name: member.name }),
                          description: messages.confirmRemoveMemberDescription,
                          yes: messages.remove,
                          run: () => remove(member.id),
                        })
                      }
                    >
                      {messages.remove}
                    </Button>
                  )}
                  {member.you && leave && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        ask({
                          title: format(messages.confirmLeaveTeam, { team: leave.team }),
                          description: messages.confirmLeaveTeamDescription,
                          yes: messages.leaveTeam,
                          run: leave.action,
                        })
                      }
                    >
                      {messages.leaveTeam}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <InvitationsCard {...props} busy={busy} run={run} />
      <AlertDialog open={open} onOpenChange={(next) => !next && !busy && setOpen(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{asked?.title}</AlertDialogTitle>
            <AlertDialogDescription>{asked?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{messages.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() =>
                run(
                  () => asked?.run(),
                  () => setOpen(false),
                )
              }
            >
              {busy ? messages.working : asked?.yes}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** A member's role, changed as it is chosen. One the visitor may not give is still said. */
function RoleSelect({
  label,
  role,
  roles,
  disabled,
  onChoose,
}: {
  label: string
  role: Role
  roles: Role[]
  disabled: boolean
  onChoose: (role: string) => void
}) {
  const listed = roles.some(({ value }) => value === role.value) ? roles : [role, ...roles]

  return (
    <Select
      items={listed}
      value={role.value}
      disabled={disabled}
      onValueChange={(chosen) => chosen !== null && chosen !== role.value && onChoose(String(chosen))}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {listed.map(({ value, label: said }) => (
          <SelectItem key={value} value={value}>
            {said}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function InviteCard({
  invite,
  roles,
  messages,
}: {
  invite: NonNullable<TeamProps['invite']>
  roles: Role[]
  messages: Messages
}) {
  const id = useId()
  // Never the most a role can do because it was first in the list.
  const least = roles.find(({ value }) => value === 'member') ?? roles.at(-1)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UserPlus className="size-4" />
          {messages.inviteMember}
        </CardTitle>
        <CardDescription>{messages.inviteMemberDescription}</CardDescription>
      </CardHeader>
      <CardContent>
        <Form action={invite}>
          {({ pending, error, formError, formRetryAfter }) => {
            const said = error('role')

            return (
              <div className="grid gap-4">
                <div className="grid items-start gap-4 sm:grid-cols-[1fr_12rem]">
                  <TextField name="email" type="email" label={messages.email} autoComplete="off" error={error} />
                  <Field data-invalid={!!said || undefined}>
                    <FieldLabel htmlFor={id}>{messages.role}</FieldLabel>
                    <Select items={roles} name="role" {...(least ? { defaultValue: least.value } : {})}>
                      <SelectTrigger id={id} className="w-full" aria-invalid={!!said || undefined}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {roles.map(({ value, label }) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {said && <FieldError>{said}</FieldError>}
                  </Field>
                </div>
                <Refused said={refusedIn(messages, formError, formRetryAfter)} />
                <Button type="submit" className="w-fit" disabled={pending}>
                  {pending ? messages.sending : messages.sendInvitation}
                </Button>
              </div>
            )
          }}
        </Form>
      </CardContent>
    </Card>
  )
}

function InvitationsCard({
  invitations = [],
  resend,
  cancel,
  messages,
  busy,
  run,
}: TeamProps & { busy: boolean; run: ReturnType<typeof useRun>[1] }) {
  if (invitations.length === 0) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Mail className="size-4" />
          {messages.invitations}
        </CardTitle>
        <CardDescription>{messages.invitationsDescription}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y rounded-md border">
          {invitations.map((each) => (
            <li key={each.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm">
              <span className="grid min-w-0 flex-1 basis-40">
                <span className="truncate font-medium">{each.email}</span>
                <span className="text-xs text-muted-foreground">
                  {each.role} ·{' '}
                  {format(each.expired ? messages.invitationExpired : messages.invitationExpires, {
                    date: each.expires,
                  })}
                </span>
              </span>
              <span className="flex items-center gap-1">
                {!each.expired && <CopyLink href={each.href} email={each.email} messages={messages} />}
                {resend && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={format(messages.resendTo, { email: each.email })}
                    onClick={() => run(() => resend(each.id), nothing)}
                  >
                    {messages.resend}
                  </Button>
                )}
                {cancel && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={format(messages.cancelInvitationTo, { email: each.email })}
                    onClick={() => run(() => cancel(each.id), nothing)}
                  >
                    {messages.cancel}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/** The link itself, for when the mail did not arrive. It is no use to anyone but whom it names. */
function CopyLink({ href, email, messages }: { href: string; email: string; messages: Messages }) {
  const [copied, setCopied] = useState(false)

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label={format(messages.copyLinkFor, { email })}
      onClick={() =>
        void navigator.clipboard?.writeText(new URL(href, window.location.href).href).then(
          () => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          },
          () => undefined,
        )
      }
    >
      {copied ? <Check /> : <Link2 />}
      {copied ? messages.copied : messages.copyLink}
    </Button>
  )
}

/** Accepted with a press, never by opening the link: a mail scanner opens links too. */
export function Invitation({ accept, decline, another, messages }: InvitationProps) {
  if (another)
    return (
      <Form action={another}>
        {({ pending, formError, formRetryAfter }) => (
          <div className="grid gap-3">
            <Refused said={refusedIn(messages, formError, formRetryAfter)} />
            <Button type="submit" variant="outline" className="w-full" disabled={pending}>
              {messages.useAnotherAccount}
            </Button>
          </div>
        )}
      </Form>
    )

  if (!accept) return null

  return (
    <div className="grid gap-3">
      <Form action={accept}>
        {({ pending, formError, formRetryAfter }) => (
          <div className="grid gap-3">
            <Refused said={refusedIn(messages, formError, formRetryAfter)} />
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? messages.working : messages.acceptInvitation}
            </Button>
          </div>
        )}
      </Form>
      {decline && (
        <Form action={decline}>
          {({ pending, formError, formRetryAfter }) => (
            <div className="grid gap-3">
              <Refused said={refusedIn(messages, formError, formRetryAfter)} />
              <Button type="submit" variant="ghost" className="w-full" disabled={pending}>
                {messages.declineInvitation}
              </Button>
            </div>
          )}
        </Form>
      )}
    </div>
  )
}
