// The team page and an invitation as shadcn draws them.

import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import { english } from '../src/admin/messages'
import type { TeamProps } from '../src/admin/theme'
import { Invitation, Team } from '../src/shadcn/team'

const html = (node: ReactNode) =>
  renderToReadableStream(node).then(async (stream) => (await stream.allReady, new Response(stream).text()))
const action = async () => undefined
const roles = [
  { value: 'admin', label: 'Admin' },
  { value: 'member', label: 'Member' },
]
const member = { id: '1', name: 'Ada', email: 'ada@press.test', you: false, change: false, remove: false }
const props: TeamProps = {
  members: [{ ...member, role: { value: 'owner', label: 'Owner' } }],
  total: 1,
  roles,
  changeRole: action,
  remove: action,
  messages: english,
}

test('someone who may only look sees who is in the team, and nothing to press', async () => {
  const page = await html(<Team {...props} />)

  expect(page).toContain('ada@press.test')
  expect(page).toContain('Owner')
  expect(page).not.toContain('<button')
  expect(page).not.toContain('<form')
})

test('someone who may do it all gets a role to choose, Remove, Leave, the invitation form and what is waiting', async () => {
  const page = await html(
    <Team
      {...props}
      members={[
        { ...member, you: true, role: { value: 'owner', label: 'Owner' } },
        // A role that is none of those they may give is still said.
        { ...member, id: '2', name: 'Bo', change: true, remove: true, role: { value: 'old', label: 'Old role' } },
      ]}
      total={5}
      leave={{ team: 'Acme', action }}
      invite={action}
      invitations={[
        { id: 'a', email: 'cy@press.test', role: 'Member', href: '/invite/a', expired: false, expires: '1 Jan' },
        { id: 'b', email: 'di@press.test', role: 'Member', href: '/invite/b', expired: true, expires: '2 Jan' },
      ]}
      resend={action}
      cancel={action}
    />,
  )

  expect(page).toContain('aria-label="Role of Bo"')
  expect(page).toContain('Old role')
  expect(page).toContain('aria-label="Remove Bo"')
  expect(page).toContain('Leave')
  expect(page).toContain('The first 2 of 5.')
  expect(page).toMatch(/<input[^>]*name="email"/)
  // Posted before JavaScript runs, and the least of them until chosen.
  expect(page).toMatch(/<input[^>]*name="role"[^>]*value="member"|<input[^>]*value="member"[^>]*name="role"/)
  expect(page).toContain('Expires 1 Jan')
  expect(page).toContain('Expired 2 Jan')
  // A link that no longer opens is not one to copy.
  expect(page).toContain('Copy the invitation link for cy@press.test')
  expect(page).not.toContain('Copy the invitation link for di@press.test')
})

test('an invitation is accepted by posting a form, and one that is gone has no button', async () => {
  const open = await html(<Invitation accept={action} decline={action} messages={english} />)

  expect(open.match(/<form/g)).toHaveLength(2)
  expect(await html(<Invitation another={action} messages={english} />)).toContain('Use another account')
  expect(await html(<Invitation messages={english} />)).not.toContain('<button')
})
