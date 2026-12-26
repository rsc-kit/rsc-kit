// Asking who someone is again, before an action that says confirmIdentity.
//
// Confirmed is a session made in the last ten minutes - they have just signed
// in - or a cookie saying they gave their password or a code since. The cookie
// is signed, with a key made from RSC_SIGNING_SECRET, over the session it is
// for and when it ends: another session's, one kept past its time or one made
// up is not a confirmation.

import { signFor, verifyFor } from '@rsc-kit/core/changed'
import { cookies, requestPageUrl } from '@rsc-kit/core/request'

/** How long a confirmation lasts, in seconds. */
export const CONFIRMED_FOR = 10 * 60

const COOKIE = 'press-confirmed'
/** The key's purpose, so no other signature the app hands out is one of these. */
const PURPOSE = 'press-identity'

/** The session a confirmation is of: its id, and when it was made. */
export interface ConfirmedSession {
  id?: string | number
  createdAt?: Date | string | number
}

const now = () => Math.floor(Date.now() / 1000)

/** Whether this session's visitor signed in, or said who they are, in the last ten minutes. */
export async function confirmedLately(session: ConfirmedSession | null | undefined): Promise<boolean> {
  if (session?.id === undefined) return false

  const made = session.createdAt === undefined ? Number.NaN : new Date(session.createdAt).getTime() / 1000

  if (now() - made < CONFIRMED_FOR) return true

  const value = (await cookies()).get(COOKIE)?.value ?? ''
  const dot = value.indexOf('.')
  const until = Number(value.slice(0, dot))

  if (dot <= 0 || value.length > 200 || !Number.isSafeInteger(until) || until <= now()) return false

  return verifyFor(PURPOSE, `${until}|${session.id}`, value.slice(dot + 1))
}

/** This session's visitor said who they are, just now. */
export async function keepConfirmed(session: ConfirmedSession | null | undefined): Promise<void> {
  if (session?.id === undefined) return

  const until = now() + CONFIRMED_FOR

  ;(await cookies()).set(COOKIE, `${until}.${await signFor(PURPOSE, `${until}|${session.id}`)}`, {
    path: '/',
    maxAge: CONFIRMED_FOR,
    httpOnly: true,
    sameSite: 'lax',
    secure: requestPageUrl()?.startsWith('https:') ?? false,
  })
}
