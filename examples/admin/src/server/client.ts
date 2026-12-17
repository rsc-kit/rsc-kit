'use server'

import { createActionClient } from '@rsc-kit/core/action'
import { ServerAuthenticationError } from '@rsc-kit/core/errors'
import { currentUser as signedIn } from '@/admin/session'

// Every action and query in this app is built from one of these clients, so
// the check runs before the body and cannot be forgotten:
//
//   export const createPost = authedClient.input(schema).handler(async ({ input, ctx }) => …)
//   export const getPosts   = publicClient.query(async () => …)
//
// Every action is built on one or the other, and the build fails on an export
// that is neither - publicClient is public because it says so, not by default.
//
// An action is a public endpoint - anyone can call it, with any arguments -
// so the check belongs here, never in the component that shows the button.

const client = createActionClient()

/** Anyone may call it: public reads, a contact form. */
export const publicClient = client.public()

/** Only someone signed in; ctx.user is theirs inside the action. */
export const authedClient = client.use(async ({ next }) => {
  const user = await currentUser()

  if (!user) throw new ServerAuthenticationError()

  return next({ ctx: { user } })
})

/** Who is calling: the panel's signed-in user, from the example's stand-in session. */
async function currentUser(): Promise<{ name: string } | null> {
  return signedIn()
}
