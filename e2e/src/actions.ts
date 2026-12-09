'use server'

import { cookies } from '@rsc-kit/core/request'
import { draftMode } from '@rsc-kit/core/draft'
import { revalidate } from '@rsc-kit/core/revalidate'
import { redirect } from '@rsc-kit/core/redirect'
import { createActionClient, fieldErrors, refuse } from '@rsc-kit/core/action'
import { httpHostCalls } from '@rsc-kit/core/adapter/host-calls'
import { markHostAction } from '@rsc-kit/core/internal/form-args'

/** A Standard Schema, as much of one as these need. */
type Schema<Out> = {
  '~standard': { version: 1; vendor: string; validate: (value: unknown) => { value: Out }; types?: { input: unknown; output: Out } }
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
      value: Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, String(v)])),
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

// What a stub the build generated for a backend action does when the backend
// refuses it (Go's Refuse(503, ...), Laravel's abort(429, ...)): throws, from a
// stub, marked the way the build marks one. The message was written for the
// person asking.
export async function busy(): Promise<void> {
  refuse('The queue is busy, try again in a minute', undefined, { status: 503 })
}

markHostAction(busy, 'Queue.busy')

// What a stub for a backend action does when the backend refuses its INPUT
// (Laravel's ValidationException, a Go Invalid): throws, from the stub.
export async function invalid(): Promise<void> {
  fieldErrors({ name: 'Name is required', '': 'Check the form' })
}

markHostAction(invalid, 'Projects.create')

// A stub for a backend action whose record the platform could not find: the
// host call answers Refuse(404, ...), as Go does for a cron job that was deleted.
const platform = httpHostCalls({
  endpoint: 'http://platform.test/_rsc/call',
  secret: 's',
  fetch: (async () =>
    new Response(JSON.stringify({ error: 'That cron job no longer exists', refusalStatus: 404 }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })) as never,
})

export async function runCron(): Promise<void> {
  await platform('Crons.run', 7)
}

markHostAction(runCron, 'Crons.run')

// A tab asks for the header it does not render: it is the layout's, and a
// section, so it is refreshed by name from any page beneath it.
export const refreshDeskHeader = open.handler(async () => {
  revalidate('header')
})

// A stub for a backend action that failed there - Laravel with app.debug on,
// Go with Debug: a 500 carrying the backend's own exception and frames. In
// development the page opens the overlay with them; in production it says
// nothing more than it did.
const failing = httpHostCalls({
  endpoint: 'http://backend.test/__rsc/host-call',
  secret: 's',
  fetch: (async () =>
    new Response(
      JSON.stringify({
        error: 'Add [email] to fillable property to allow mass assignment on [App\\Models\\NotificationRequest].',
        debug: {
          type: 'Illuminate\\Database\\Eloquent\\MassAssignmentException',
          message: 'Add [email] to fillable property to allow mass assignment on [App\\Models\\NotificationRequest].',
          trace: [
            'vendor/laravel/framework/src/Illuminate/Database/Eloquent/Model.php:711',
            'app/Rsc/Actions/Notification.php:20 Illuminate\\Database\\Eloquent\\Model::__callStatic()',
          ],
        },
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    )) as never,
})

export async function notifyMe(): Promise<void> {
  await failing('Notification', { email: 'a@b.c' })
}

markHostAction(notifyMe, 'Notification')

// A sign-up behind a <Honeypot />: remembers which fields reached it, so a
// test can tell a dropped post from one that ran, and see the trap never does.
export const subscribe = open.input(fields).handler(async ({ input }) => {
  ;(await cookies()).set('subscribed', Object.keys(input).filter((key) => !key.startsWith('$ACTION')).join(','), { path: '/' })
  revalidate('all')
})

// Draft mode off, from the page it was on: the page comes back published.
export const leaveDraft = open.handler(async () => {
  await (await draftMode()).disable()
})
