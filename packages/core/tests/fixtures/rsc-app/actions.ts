'use server'

// Relative, not '@rsc-kit/core/action': the plugin's alias maps the package
// specifier onto src/js/, and this module is src/action.ts.
import { createActionClient, fieldErrors, refuse } from '../../../src/action'
import { renderCard } from './ssrRender'

const action = createActionClient({ onError: () => 'Something went wrong.' })

// Every action here is open: the fixture tests what an action does, not who
// may call it. The standings have tests of their own (declaredActions.test.ts).
const open = action.public()

// The arguments an action takes, checked by type. Hand-written to the Standard
// Schema contract, so the fixture depends on no library.
type Kind = 'string' | 'number' | 'file'
type Of<K extends Kind> = K extends 'string' ? string : K extends 'number' ? number : File

function tuple<const K extends Kind[]>(...kinds: K) {
  return {
    '~standard': {
      version: 1 as const,
      vendor: 'fixture',
      validate: (value: unknown) => {
        const fits =
          Array.isArray(value) &&
          value.length === kinds.length &&
          kinds.every((kind, i) => (kind === 'file' ? value[i] instanceof File : typeof value[i] === kind))

        return fits
          ? { value: value as { [I in keyof K]: Of<K[I]> } }
          : { issues: [{ message: `Expected (${kinds.join(', ')})` }] }
      },
      types: undefined as unknown as { input: { [I in keyof K]: Of<K[I]> }; output: { [I in keyof K]: Of<K[I]> } },
    },
  }
}

// fieldErrors() thrown by a handler is a refusal, answered the way a schema's
// is - bound here, as a form beside each handle would bind it.
export const claim = open.args(tuple('string')).handler(async ({ args: [handle] }) => {
  if (handle === 'taken') return fieldErrors({ handle: 'Already taken' })

  return { handle }
})

export const greet = open.args(tuple('string')).handler(async ({ args: [name] }) => {
  return { message: `Hi ${name} from a server action`, ranAt: 'server' }
})

// Exercises the multipart path: a File argument only survives if the worker
// rebuilds FormData from the raw bytes PHP forwarded.
export const upload = open.args(tuple('file', 'string')).handler(async ({ args: [file, label] }) => {
  const bytes = new Uint8Array(await file.arrayBuffer())

  return {
    label,
    name: file.name,
    type: file.type,
    size: bytes.length,
    firstBytes: Array.from(bytes.slice(0, 4)),
  }
})

// Calls back into the host, so a test can answer with a refusal and see what
// the worker puts on the wire. PHP turns those frames into a 422, a redirect
// or a 401 — none of which is reachable from an action that never asks.
export const needsHost = open.args(tuple('string')).handler(async ({ args: [name] }) => {
  return await (globalThis as never as { rpc: (fn: string, ...a: unknown[]) => Promise<unknown> }).rpc(
    'checkAccess',
    name,
  )
})

// Reports how many copies of itself were running at once.
//
// Timing cannot answer this: a queue and a pool differ by a few hundred
// milliseconds and a loaded machine covers that. A counter cannot be argued
// with — `peak: 2` means both were inside at the same moment.
let running = 0
let peak = 0

export const overlapping = open.args(tuple('string', 'number')).handler(async ({ args: [label, ms] }) => {
  running++
  peak = Math.max(peak, running)

  await new Promise((r) => setTimeout(r, ms))

  running--

  return { label, peak }
})

// A form submission validated by the host, not by this process.
//
// There is no error handling here, and that is the point. The host refuses the
// input on its own reply, the transport raises it, and createActionClient
// turns it into the returned { validationErrors } that useForm reads. What
// this used to need was hand-written reshaping that every app would repeat and
// some would get wrong by throwing instead of returning — React serialises a
// rejected server action opaquely, so a thrown validation error reaches the
// browser as "an error occurred" with every field it named gone.
const anyOrder = {
  '~standard': { version: 1, vendor: 'fixture', validate: (value: unknown) => ({ value }) },
} as const

export const createOrder = open.input(anyOrder as never).handler(async ({ input }) => {
  const form = input as unknown as FormData | Record<string, unknown>

  // FormData or a plain object, because which one arrives is not the action's
  // to decide. encodeReply serialises a FormData holding only string fields as
  // an object, so an action reaching straight for .get() throws "form.get is
  // not a function" for exactly the submissions that should be simplest.
  const read = (field: string): string => {
    const source = form as FormData

    return String(
      (typeof source.get === 'function' ? source.get(field) : (form as Record<string, unknown>)[field]) ?? '',
    )
  }

  return await (globalThis as any).rpc('Orders.validate', {
    name: read('name'),
    quantity: read('quantity'),
  })
})

// A schema on an action: validated by the engine, on the server, with the
// same helper the form uses in the browser. Hand-written to the Standard
// Schema contract, so the fixture depends on no library. The helper carried
// "use client" once, and this call reached a client-reference stub instead:
// "client reference export 'validateWith' is called on server".
const named = {
  '~standard': {
    version: 1,
    vendor: 'fixture',
    validate: (value: unknown) => {
      const name = (value as { name?: unknown } | null)?.name

      return typeof name === 'string' && name.length > 0
        ? { value: { name } }
        : { issues: [{ message: 'A name is required', path: ['name'] }] }
    },
  },
} as const

export const rename = open.input(named as never).handler(async ({ input }) => ({
  renamed: (input as { name: string }).name,
}))

// HTML rendered by react-dom/server, from an action: the module that renders
// carries "use ssr", and this call crosses into the ssr environment.
export const card = open.args(tuple('string')).handler(async ({ args: [title] }) => {
  return { html: await renderCard(title) }
})

// Posted by a form before the page had a runtime: the fields arrive as a
// FormData, the cookie it sets must land, and the redirect it throws must
// be followed. What the guide promises a javascript-free form.
const subscription = {
  '~standard': {
    version: 1,
    vendor: 'fixture',
    validate: (value: unknown) => {
      const { email, then } = (value ?? {}) as { email?: unknown; then?: unknown }

      return { value: { email: String(email ?? ''), then: then === undefined ? undefined : String(then) } }
    },
  },
} as const

export const subscribe = open.input(subscription as never).handler(async ({ input }): Promise<void> => {
  const { cookies } = await import('../../../src/request')
  const { redirect } = await import('../../../src/redirect')
  const { email, then } = input as { email: string; then?: string }

  if (!email.includes('@')) return

  const jar = await cookies()

  jar.set('subscribed', email, { path: '/' })

  if (then === 'go') redirect('/subscribed' as never)
})

// A <Form> action that refuses, for a browser posting without a runtime:
// the refusal has to come back seated in the form on the re-rendered page.
export const signup = open
  .input({
    '~standard': {
      version: 1,
      vendor: 'fixture',
      validate: (value: unknown) => {
        const email = String((value as { email?: unknown })?.email ?? '')

        return email.includes('@')
          ? { value: { email } }
          : { issues: [{ message: 'Needs an @', path: ['email'] }] }
      },
    },
  } as never)
  .handler(async ({ input }) => {
    const { email } = input as { email: string }

    // A refusal about the form, not a field: what formError shows.
    if (email === 'taken@example.com') refuse('That address already has an account.')

    return { welcomed: email }
  })

// Reads the row through cache() before writing it, as a guard would have,
// then asks for the page again. The re-render must see the write.
export const renameAfterRead = open.args(tuple('string')).handler(async ({ args: [next] }) => {
  const { currentName, setName } = await import('./renamed')
  const { revalidate } = await import('../../../src/revalidate')

  const was = await currentName()

  setName(next)
  revalidate('page')

  return { was, now: next }
})

/** The page this action was posted from, as a host call would carry it. */
export const postedFromPage = open.handler(async () => {
  const { actionPage } = await import('../../../src/request')

  return { page: actionPage() }
})

/** Two host calls in one tick, as an action that reads and writes at once makes them. */
export const twoCallsAtOnce = open.handler(async () => {
  const rpc = (globalThis as never as { rpc: (fn: string, ...a: unknown[]) => Promise<unknown> }).rpc

  await Promise.all([rpc('Registration.store'), rpc('Audit.write')])

  return { done: true }
})
