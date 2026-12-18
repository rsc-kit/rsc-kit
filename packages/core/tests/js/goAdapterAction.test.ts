// A server action, posted the way a browser posts it, validated in Go.
//
// The other Go tests drive rendering. This one drives a mutation over the real
// endpoint: POST to the page that shows it, with the id the build assigned and a body
// encodeReply produced, decoded back through the Flight client. Nothing is
// called directly — if the id, the encoding, the host call or the revalidation
// envelope disagreed, this is where it would show.
//
// It answers the question a form asks: can the backend say "this field is
// wrong" and can the browser put that message under that input.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { createRscHandler } from '../../src/host'
import { httpHostCalls } from '../../src/hostCalls'
import { buildFixtureOnce, bundlePath, outDir, startGoHost, realFetch } from './goHost'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('goAdapterAction.test.ts')

const hasGo = Bun.which('go') !== null
const SECRET = 'action-secret'

let handle: (request: Request) => Promise<Response | null>
let stop: (() => void) | null = null
let actionId = ''
let encodeReply: (value: unknown) => Promise<string | FormData>
let createFromReadableStream: (stream: ReadableStream, options?: unknown) => Promise<unknown>

beforeAll(async () => {
  if (!hasGo) return

  await buildFixtureOnce()

  const client = await import('react-server-dom-webpack/client.edge')
  encodeReply = client.encodeReply
  createFromReadableStream = client.createFromReadableStream

  // The id the build assigned, read out of the bundle rather than written
  // down here: it is a content hash of the module, so it changes whenever
  // actions.ts does, and a hardcoded one would rot into a 404 that reads as
  // the action being gone.
  const source = await Bun.file(join(outDir, 'dist/rsc/index.js')).text()
  // The entry whose module exports createOrder, not the first entry: the
  // table is one entry per "use server" file and the fixture has several.
  const hash = source.match(/"([a-f0-9]+)": async \(\) => \{\s*const \{[^}]*\bcreateOrder\b/)?.[1]

  if (!hash) throw new Error('could not find the server-reference id in the bundle')

  actionId = `${hash}#createOrder`

  const { address, kill } = await startGoHost(SECRET)
  stop = kill

  const engine = await import(bundlePath)

  handle = createRscHandler({
    engine,
    hostCalls: httpHostCalls({
      endpoint: `${address}/__rsc/host-call`,
      secret: SECRET,
      fetch: realFetch,
    }),
  })
}, 180_000)

afterAll(() => stop?.())

/** Post one action call to a page, exactly as the client runtime does. */
async function post(form: FormData, page: string): Promise<Response> {
  const encoded = await encodeReply([form])
  const wrapped = new Response(encoded as BodyInit)
  const contentType = wrapped.headers.get('content-type') ?? 'text/plain;charset=UTF-8'
  const body = new Uint8Array(await wrapped.arrayBuffer())

  const headers: Record<string, string> = {
    'X-RSC-Action': actionId,
    // The body travels as octet-stream so a host that parses multipart cannot
    // consume it first; its real type rides in its own header.
    'X-RSC-Content-Type': contentType,
    'Content-Type': 'application/octet-stream',
  }

  return (await handle(new Request(page, { method: 'POST', headers, body })))!
}

/** Post it to a page that shows it - the ledger's OrderForm imports createOrder - and read the answer. */
async function callAction(form: FormData, page = 'http://app.test/ledger'): Promise<any> {
  const response = await post(form, page)

  expect(response.status).toBe(200)

  return await createFromReadableStream(response!.body as ReadableStream, {
    serverConsumerManifest: { moduleMap: {}, moduleLoading: null },
  })
}

describe.skipIf(!hasGo)('a server action validated in Go', () => {
  test('an invalid submission comes back as field errors, not as a failure', async () => {
    const form = new FormData()

    form.set('name', '')
    form.set('quantity', 'abc')

    const answer = await callAction(form)

    // Returned, not thrown. A rejected server action is serialised opaquely —
    // production keeps only a digest — so throwing would lose every field name
    // here and the form would have nothing to show.
    expect(answer.validationErrors).toEqual({
      name: ['The name field is required.'],
      quantity: ['The quantity must be a number.'],
    })
  })

  test('each field is answered on its own, so a form can mark them separately', async () => {
    const form = new FormData()

    form.set('name', 'a valid name')
    form.set('quantity', '0')

    const answer = await callAction(form)

    expect(Object.keys(answer.validationErrors)).toEqual(['quantity'])
    expect(answer.validationErrors.quantity).toEqual(['The quantity must be at least 1.'])
  })

  test('a valid submission runs the write and returns what Go made', async () => {
    const form = new FormData()

    form.set('name', 'a crate of apples')
    form.set('quantity', '3')

    const answer = await callAction(form)

    // createActionClient wraps a success as { data }, and a refusal as
    // { validationErrors } — one envelope, so a caller never has to guess
    // which shape it got.
    // Inside the envelope of what it re-rendered, now that it has a page.
    const result = answer.result ?? answer

    expect(result.validationErrors).toBeUndefined()
    expect(result.data.order).toEqual({ name: 'a crate of apples', quantity: 3 })
  })

  // What Go marked stale travels back with the answer, so the list showing the
  // new order re-renders without the browser asking for it.
  test('what Go invalidated is re-rendered into the answer', async () => {
    const form = new FormData()

    form.set('name', 'another crate')
    form.set('quantity', '2')

    const answer = await callAction(form, 'http://app.test/ledger')

    expect(answer.__rscRevalidated).toBeDefined()
    expect(Object.keys(answer.__rscRevalidated)).toContain('orders')
    expect(answer.result.data.order).toEqual({ name: 'another crate', quantity: 2 })
  })

  test('called from a page without that region, it answers and refreshes nothing', async () => {
    // Go names what changed, not where it was called from - it cannot know.
    // A region of another page is nothing to refresh here; it used to fail
    // the action with "no section or slot of this page by that name".
    const form = new FormData()

    form.set('name', 'a crate elsewhere')
    form.set('quantity', '1')

    // /actions imports the whole module, createOrder with it, and has no orders section.
    const answer = await callAction(form, 'http://app.test/actions')

    expect(Object.keys(answer.__rscRevalidated ?? {})).not.toContain('orders')
    expect((answer.result ?? answer).data.order).toEqual({ name: 'a crate elsewhere', quantity: 1 })
  })

  // /static shows no action at all. Answered as an id nobody registered, and
  // nothing ran: the order would otherwise have been written by posting it
  // past whatever guards the page that really shows it.
  test('posted to a page that does not show it, it is unknown there', async () => {
    const form = new FormData()

    form.set('name', 'a crate from nowhere')
    form.set('quantity', '1')

    expect((await post(form, 'http://app.test/static')).status).toBe(404)
  })

  test('a failed validation invalidates nothing', async () => {
    const form = new FormData()

    form.set('name', '')
    form.set('quantity', '1')

    const answer = await callAction(form, 'http://app.test/ledger')

    expect(answer.__rscRevalidated).toBeUndefined()
    expect(answer.validationErrors.name).toEqual(['The name field is required.'])
  })
})
