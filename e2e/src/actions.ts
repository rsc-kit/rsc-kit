'use server'

import { cookies } from '@rsc-kit/core/request'
import { draftMode } from '@rsc-kit/core/draft'
import { revalidate } from '@rsc-kit/core/revalidate'
import { redirect } from '@rsc-kit/core/redirect'
import { createActionClient, fieldErrors, refuse } from '@rsc-kit/core/action'

/** A Standard Schema, as much of one as these need. */
type Schema<Out> = {
  '~standard': {
    version: 1
    vendor: string
    validate: (value: unknown) => { value: Out }
    types?: { input: unknown; output: Out }
  }
}

// Nothing here is behind a sign-in: every action the demo's pages post is
// anyone's to call, and says so.
const open = createActionClient().public()

/** A form's fields as they were posted, every one a string. */
const fields: Schema<Record<string, string>> = {
  '~standard': {
    version: 1,
    vendor: 'e2e',
    validate: (value) => ({
      value: Object.fromEntries(
        Object.entries((value ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
      ),
    }),
  },
}

// The demo's add to cart: a cookie, and the whole document rendered again.
export const addToCart = open.input(fields).handler(async ({ input }) => {
  const jar = await cookies()
  const count = Number(jar.get('cart')?.value ?? 0) + 1

  jar.set('cart', String(count), { path: '/' })
  revalidate('all')

  return `Added ${input.product}`
})

// Sign in, and go back to the page you came from: a cookie the page reads,
// and a redirect to a page the router may still be holding.
export const signInAndReturn = open.input(fields).handler(async ({ input }) => {
  ;(await cookies()).set('signed-in', 'yes', { path: '/' })
  redirect(input.to as never)
})

// Rename a project, and ask for the page it was called from again - which is
// at the old address, and now redirects from inside its boundary.
export const renameProject = open.input(fields).handler(async ({ input }) => {
  ;(await cookies()).set('project', input.to!, { path: '/' })
  revalidate('page')
})

// Refused, with a message written for the person asking.
export const busy = open
  .input(fields)
  .handler(async () => refuse('The queue is busy, try again in a minute', undefined, { status: 503 }))

// Its input refused.
export const invalid = open
  .input(fields)
  .handler(async () => fieldErrors({ name: 'Name is required', '': 'Check the form' }))

// A record that is gone: refused 404.
export const runCron = open
  .input(fields)
  .handler(async () => refuse('That cron job no longer exists', undefined, { status: 404 }))

/** What a refused delete names: the records still using the project. */
const blockers: Schema<{ blockers: { id: number; href: string }[] }> = {
  '~standard': {
    version: 1,
    vendor: 'e2e',
    validate: (value) => ({ value: value as { blockers: { id: number; href: string }[] } }),
  },
}

// Refused with something to act on: the message, and data for the page,
// which reaches it only through a declared .refusal(schema).
export const deleteProject = open
  .input(fields)
  .refusal(blockers)
  .handler(async () => refuse('Still in use', { blockers: [{ id: 7, href: '/orders/7' }] }, { status: 409 }))

// A tab asks for the header it does not render: it is the layout's, and a
// section, so it is refreshed by name from any page beneath it.
export const refreshDeskHeader = open.handler(async () => {
  revalidate('header')
})

// An action that fails: in development the page opens the overlay with the
// error and its stack; in production it says nothing more than 500.
// A handler's throw is answered as { serverError }, so this one is built
// wrong instead: a middleware that returns without calling next(). The type
// refuses one, so it is cast; a JavaScript file would not be told.
export const notifyMe = createActionClient()
  .use((async () => undefined) as never)
  .handler(async () => 'saved')

// A sign-up behind a <Honeypot />: remembers which fields reached it, so a
// test can tell a dropped post from one that ran, and see the trap never does.
export const subscribe = open.input(fields).handler(async ({ input }) => {
  ;(await cookies()).set(
    'subscribed',
    Object.keys(input)
      .filter((key) => !key.startsWith('$ACTION'))
      .join(','),
    { path: '/' },
  )
  revalidate('all')
})

// Draft mode off, from the page it was on: the page comes back published.
export const leaveDraft = open.handler(async () => {
  await (await draftMode()).disable()
})

// Saves, and goes to another page: what a form that warns does most.
export const saveAndLeave = open.input(fields).handler(async () => {
  redirect('/about' as never)
})
