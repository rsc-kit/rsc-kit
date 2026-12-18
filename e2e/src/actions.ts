'use server'

import { cookies } from '@rsc-kit/core/request'
import { draftMode } from '@rsc-kit/core/draft'
import { revalidate } from '@rsc-kit/core/revalidate'
import { redirect } from '@rsc-kit/core/redirect'
import { createActionClient, fieldErrors, refuse } from '@rsc-kit/core/action'
import { httpHostCalls } from '@rsc-kit/core/adapter/host-calls'
import { hostAction, markHostAction } from '@rsc-kit/core/internal/form-args'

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

// The backend these stubs call, standing in for Laravel's or Go's: the build's
// stubs call the host global with the function's name, and so do these.
const backend: Record<string, (...args: unknown[]) => Promise<unknown>> = {
  // Refused (Go's Refuse(503, ...), Laravel's abort(429, ...)), with a
  // message written for the person asking.
  'Queue.busy': async () => refuse('The queue is busy, try again in a minute', undefined, { status: 503 }),
  // Its INPUT refused (Laravel's ValidationException, a Go Invalid).
  'Projects.create': async () => fieldErrors({ name: 'Name is required', '': 'Check the form' }),
  // A record the platform could not find: Refuse(404, ...), as Go answers for
  // a cron job that was deleted.
  'Crons.run': async () => platform('Crons.run', 7),
  // Refused with something to act on: Laravel's Rsc::refuse('Still in use',
  // ['blockers' => ...]), Go's RefuseWith - as the endpoint answers it.
  'Projects.delete': async () => blocked('Projects.delete', 7),
  // Failed there - see notifyMe.
  Notification: async () => failing('Notification', { email: 'a@b.c' }),
}

;(globalThis as { __e2eBackend?: unknown }).__e2eBackend = (name: string, ...args: unknown[]) => backend[name]!(...args)

// Stubs as the build writes them for a backend action.
export async function busy(...args: unknown[]) {
  return await hostAction('__e2eBackend', 'Queue.busy', args, [])
}

markHostAction(busy, 'Queue.busy')

export async function invalid(...args: unknown[]) {
  return await hostAction('__e2eBackend', 'Projects.create', args, [])
}

markHostAction(invalid, 'Projects.create')

const platform = httpHostCalls({
  endpoint: 'http://platform.test/_rsc/call',
  secret: 's',
  fetch: (async () =>
    new Response(JSON.stringify({ error: 'That cron job no longer exists', refusalStatus: 404 }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })) as never,
})

const blocked = httpHostCalls({
  endpoint: 'http://platform.test/_rsc/call',
  secret: 's',
  fetch: (async () =>
    new Response(
      JSON.stringify({
        error: 'Still in use',
        refusalStatus: 409,
        refusalData: { blockers: [{ id: 7, href: '/orders/7' }] },
      }),
      { status: 409, headers: { 'Content-Type': 'application/json' } },
    )) as never,
})

export async function deleteProject(...args: unknown[]) {
  return await hostAction('__e2eBackend', 'Projects.delete', args, [])
}

markHostAction(deleteProject, 'Projects.delete')

export async function runCron(...args: unknown[]) {
  return await hostAction('__e2eBackend', 'Crons.run', args, [])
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

export async function notifyMe(...args: unknown[]) {
  return await hostAction('__e2eBackend', 'Notification', args, [])
}

markHostAction(notifyMe, 'Notification')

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
