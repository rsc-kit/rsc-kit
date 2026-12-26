// An action with confirmIdentity: refused until the visitor says again who
// they are, and run once they have.

import { memoryStore } from '@rsc-kit/core/rate-limit'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash, createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import { passkey } from '@better-auth/passkey'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { organization, twoFactor as twoFactorPlugin } from 'better-auth/plugins'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest, withResponseDraft } from '@rsc-kit/core/request'
import { withRevalidation } from '@rsc-kit/core/revalidate'
import * as admin from '../src/admin/actions'
import { english } from '../src/admin/messages'
import { definePanel } from '../src/admin/panel'
import type { AdminTheme } from '../src/admin/theme'
import * as actions from '../src/auth/actions'
import { rscKitCookies } from '@rsc-kit/core/better-auth'
import { memorySource } from '../src/memory'
import { defineResource, fieldsOf } from '../src/resource'
import type { Columns } from '../src/resource'
import { theme as stub } from './theme'

const Nothing = () => null
const theme: AdminTheme = {
  ...stub,
  SignInPage: Nothing,
  SignIn: Nothing,
  TwoFactorChallenge: Nothing,
  SignUp: Nothing,
  PasswordReset: Nothing,
  Security: Nothing,
  Profile: Nothing,
}

const PASSWORD = 'correct-horse-battery'
const FORGOTTEN = 11 * 60 * 1000

type Account = { id: number; name: string }
type Result = {
  data?: unknown
  serverError?: string
  refusal?: { confirmIdentity: Record<string, boolean> }
  validationErrors?: Record<string, string[]>
}

let panels = 0

function setUp(asks: Record<string, unknown>, more: Record<string, unknown> = {}) {
  const path = `/ci-${++panels}`
  const login = `/ci-login-${panels}`
  const db: Record<string, any[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    twoFactor: [],
    passkey: [],
    organization: [],
    member: [],
    invitation: [],
  }
  const auth = betterAuth({
    baseURL: 'http://panel.test',
    disabledPaths: [
      '/sign-in/email',
      '/sign-up/email',
      '/two-factor/verify-totp',
      '/two-factor/verify-backup-code',
      '/passkey/generate-authenticate-options',
      '/passkey/verify-authentication',
    ],
    secret: 'a-test-secret-that-is-long-enough-to-pass-checks',
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    plugins: [twoFactorPlugin({ issuer: 'Press' }), passkey(), organization(), rscKitCookies()],
  })
  const ran: string[] = []
  const store = memorySource<Account, { name: string }>([{ id: 1, name: 'First' }], 'id', (id, values) => ({
    id,
    ...values,
  }))

  definePanel({
    signInLimit: { store: memoryStore() },
    theme,
    path,
    login,
    register: `/ci-register-${panels}`,
    auth,
    resources: [
      defineResource<Account>()({
        name: 'accounts',
        key: 'id',
        title: 'name',
        source: store,
        table: (col: Columns<Account>) => [col.text('name')],
        form: z.object({ name: z.string().min(2) }),
        rowActions: [
          { name: 'primary', label: 'Make primary', confirmIdentity: true, run: () => void ran.push('primary') },
          { name: 'ping', label: 'Ping', run: () => void ran.push('ping') },
        ],
        bulkActions: [{ name: 'close', label: 'Close', confirmIdentity: true, run: () => void ran.push('close') }],
        resourceActions: [{ name: 'sweep', label: 'Sweep', confirmIdentity: true, run: () => void ran.push('sweep') }],
        ...asks,
      } as never),
    ],
    ...more,
  } as never)

  let cookie = ''

  /** One request of the visitor's: what it answered, its cookies kept for the next. */
  async function post(run: () => Promise<unknown>): Promise<Result> {
    return withRequest(new Request('http://panel.test/x', { method: 'POST', headers: { cookie } }), () =>
      withRevalidation(() =>
        withResponseDraft(async ({ taken }) => {
          try {
            return (await withCache(run)) as Result
          } catch (error) {
            if (typeof (error as { location?: string }).location !== 'string') throw error

            return { data: { to: (error as { location: string }).location } }
          } finally {
            const all = new Map(
              cookie
                .split('; ')
                .filter(Boolean)
                .map((pair) => [pair.slice(0, pair.indexOf('=')), pair] as const),
            )

            for (const set of taken().getSetCookie()) {
              const pair = set.split(';')[0]!

              if (/max-age=0/i.test(set)) all.delete(pair.slice(0, pair.indexOf('=')))
              else all.set(pair.slice(0, pair.indexOf('=')), pair)
            }

            cookie = [...all.values()].join('; ')
          }
        }),
      ),
    )
  }

  const form = (fields: Record<string, string>) => {
    const data = new FormData()

    for (const [name, value] of Object.entries(fields)) data.set(name, value)

    return data
  }

  return {
    auth,
    db,
    path,
    login,
    ran,
    store,
    post,
    form,
    cookie: () => cookie,
    /** An account, signed in long enough ago that it must say who it is. */
    async signedUp(email = 'ada@press.test') {
      cookie = ''
      await post(() =>
        actions.registerAccount(login, form({ name: 'Ada', email, password: PASSWORD, confirm: PASSWORD })),
      )
      this.waited()
    },
    /** Every session, made eleven minutes ago. */
    waited() {
      for (const session of db.session!) session.createdAt = new Date(Date.now() - FORGOTTEN)
    },
    primary: () => post(() => admin.rowAction(path, 'accounts', path, 'primary', '1')),
    confirm: (fields: Record<string, string>) => post(() => actions.confirmIdentity(path, form(fields))),
  }
}

function totp(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''

  for (const char of secret.replace(/=+$/, '').toUpperCase())
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0')

  const counter = Buffer.alloc(8)

  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)))

  const hash = createHmac('sha1', Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2))))
    .update(counter)
    .digest()

  return String((hash.readUInt32BE(hash[hash.length - 1]! & 0xf) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest()

/** A passkey of a user's, put in the database, and what signs with it. */
function key(db: Record<string, any[]>, userId: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = publicKey.export({ format: 'jwk' })
  const id = randomBytes(16).toString('base64url')
  const cose = Buffer.concat([
    Buffer.from('a5010203262001215820', 'hex'),
    Buffer.from(jwk.x!, 'base64url'),
    Buffer.from('225820', 'hex'),
    Buffer.from(jwk.y!, 'base64url'),
  ])

  db.passkey!.push({
    id,
    name: 'Laptop',
    publicKey: cose.toString('base64'),
    userId,
    credentialID: id,
    counter: 0,
    deviceType: 'singleDevice',
    backedUp: false,
    transports: 'internal',
    createdAt: new Date(),
  })

  return (challenge: string) => {
    const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin: 'http://panel.test' }))
    const data = Buffer.concat([sha256('panel.test'), Buffer.from([0x05, 0, 0, 0, 1])])

    return {
      id,
      rawId: id,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        clientDataJSON: client.toString('base64url'),
        authenticatorData: data.toString('base64url'),
        signature: sign('sha256', Buffer.concat([data, sha256(client)]), privateKey).toString('base64url'),
      },
    }
  }
}

describe('an action that asks who the visitor is', () => {
  test('runs for one who has just signed in, and asks one who did a while ago', async () => {
    const panel = setUp({})

    await panel.signedUp()
    expect(await panel.primary()).toMatchObject({
      serverError: english.identityNeeded,
      refusal: { confirmIdentity: { password: true, code: false, passkey: false } },
    })
    expect(panel.ran).toEqual([])

    panel.db.session![0].createdAt = new Date()
    expect((await panel.primary()).serverError).toBeUndefined()
    expect(panel.ran).toEqual(['primary'])
  })

  test('their password lets it run, for ten minutes and this session alone', async () => {
    const panel = setUp({})

    await panel.signedUp()
    expect(await panel.confirm({ method: 'password', password: 'wrong' })).toMatchObject({
      validationErrors: { password: [english.wrongCredentials] },
    })
    expect((await panel.primary()).refusal).toBeDefined()

    expect((await panel.confirm({ method: 'password', password: PASSWORD })).validationErrors).toBeUndefined()
    expect((await panel.primary()).serverError).toBeUndefined()
    expect(panel.ran).toEqual(['primary'])

    const proof = panel
      .cookie()
      .split('; ')
      .find((pair) => pair.startsWith('press-confirmed='))!
    const now = Date.now

    try {
      Date.now = () => now() + FORGOTTEN
      expect((await panel.primary()).refusal).toBeDefined()
    } finally {
      Date.now = now
    }

    // Another visitor with the first one's cookie, and one made up.
    await panel.signedUp('eve@press.test')
    const asEve = (value: string) =>
      withRequest(
        new Request('http://panel.test/x', { method: 'POST', headers: { cookie: `${panel.cookie()}; ${value}` } }),
        () =>
          withRevalidation(() => withCache(() => admin.rowAction(panel.path, 'accounts', panel.path, 'primary', '1'))),
      )

    expect(((await asEve(proof)) as Result).refusal).toBeDefined()
    expect(((await asEve('press-confirmed=99999999999.made-up')) as Result).refusal).toBeDefined()
    expect(panel.ran).toEqual(['primary'])
  })

  test('with two-factor on it takes a code or a recovery code, and never the password alone', async () => {
    const panel = setUp({})

    await panel.signedUp()

    const setup = (await panel.post(() => actions.enableTwoFactor(panel.path, panel.form({ password: PASSWORD }))))
      .data as { uri: string; recoveryCodes?: string[]; codes?: string[] }
    const secret = new URL(setup.uri).searchParams.get('secret')!

    await panel.post(() => actions.confirmTwoFactor(panel.path, panel.form({ code: totp(secret) })))
    panel.waited()

    expect((await panel.primary()).refusal).toEqual({
      confirmIdentity: { code: true, password: false, passkey: false },
    })
    expect((await panel.confirm({ method: 'password', password: PASSWORD })).validationErrors).toBeDefined()
    expect((await panel.confirm({ method: 'totp', code: '000000' })).validationErrors).toEqual({
      code: [english.wrongCode],
    })
    expect((await panel.primary()).refusal).toBeDefined()

    await panel.confirm({ method: 'totp', code: totp(secret) })
    expect((await panel.primary()).serverError).toBeUndefined()

    // A recovery code, in a session that has confirmed nothing.
    for (const session of panel.db.session!) session.id = `${session.id}-other`
    expect((await panel.primary()).refusal).toBeDefined()
    await panel.confirm({ method: 'recovery', code: (setup.recoveryCodes ?? setup.codes)![0]! })
    expect((await panel.primary()).serverError).toBeUndefined()
  })

  test("a passkey lets it run, in the same organization; someone else's does not", async () => {
    const panel = setUp({})

    await panel.signedUp('eve@press.test')
    const eves = key(panel.db, panel.db.user![0].id)

    await panel.signedUp()
    const ada = panel.db.user![1].id
    const adas = key(panel.db, ada)

    panel.db.organization!.push({ id: 'org', name: 'Org', slug: 'org', createdAt: new Date() })
    panel.db.member!.push({ id: 'm', organizationId: 'org', userId: ada, role: 'owner', createdAt: new Date() })

    const before = panel.db.session!.find((session) => session.userId === ada)

    before.activeOrganizationId = 'org'
    expect((await panel.primary()).refusal).toEqual({
      confirmIdentity: { code: false, password: true, passkey: true },
    })

    const challenge = async () =>
      ((await panel.post(() => actions.identityPasskeyOptions(panel.path))).data as { challenge: string }).challenge
    const answer = async (signed: ReturnType<typeof key>) => {
      const response = signed(await challenge())

      return panel.post(() => actions.confirmIdentityWithPasskey(panel.path, { response }))
    }

    expect((await answer(eves)).serverError).toBe(english.passkeyNotConfirmed)
    expect((await panel.primary()).refusal).toBeDefined()

    expect((await answer(adas)).serverError).toBeUndefined()
    expect((await panel.primary()).serverError).toBeUndefined()

    const sessions = panel.db.session!.filter((session) => session.userId === ada)

    expect(sessions).toHaveLength(1)
    expect(sessions[0].id).not.toBe(before.id)
    expect(sessions[0].activeOrganizationId).toBe('org')
  })

  test('one with no way of their own signs in again, and comes back', async () => {
    const panel = setUp({})

    await panel.signedUp()
    panel.db.account!.length = 0
    expect((await panel.primary()).refusal).toEqual({
      confirmIdentity: { code: false, password: false, passkey: false },
    })

    const answer = await panel.post(() =>
      actions.confirmBySigningIn(panel.path, panel.form({ to: `${panel.path}/accounts?page=2` })),
    )

    expect(answer.data).toEqual({ to: `${panel.login}?to=${encodeURIComponent(`${panel.path}/accounts?page=2`)}` })
    expect(panel.db.session).toEqual([])
  })

  test("guesses are counted by the panel's signInLimit", async () => {
    const panel = setUp({})

    await panel.signedUp('guessed@press.test')
    for (let guess = 0; guess < 5; guess++) await panel.confirm({ method: 'password', password: `guess-${guess}` })

    expect((await panel.confirm({ method: 'password', password: PASSWORD })).serverError).toContain('Too many')
    expect((await panel.primary()).refusal).toBeDefined()
  })
})

describe('what asks', () => {
  test('bulk and resource actions that say so; the others run', async () => {
    const panel = setUp({})

    await panel.signedUp()

    const bulk = () => panel.post(() => admin.bulkRecords(panel.path, 'accounts', 'close', ['1']))
    const sweep = () => panel.post(() => admin.resourceAction(panel.path, 'accounts', 'sweep'))

    expect((await bulk()).refusal).toBeDefined()
    expect((await sweep()).refusal).toBeDefined()
    expect(
      (await panel.post(() => admin.rowAction(panel.path, 'accounts', panel.path, 'ping', '1'))).refusal,
    ).toBeUndefined()
    expect(panel.ran).toEqual(['ping'])

    await panel.confirm({ method: 'password', password: PASSWORD })
    await bulk()
    await sweep()
    expect(panel.ran).toEqual(['ping', 'close', 'sweep'])
  })

  test("a resource's own create and delete, after the form's own errors", async () => {
    const panel = setUp({ confirmIdentity: ['create', 'delete'] })

    await panel.signedUp()

    const save = (id: string | null, name: string) =>
      panel.post(() => admin.saveRecord(panel.path, 'accounts', id, null, panel.form({ name })))

    expect((await save(null, 'x')).validationErrors).toBeDefined()
    expect((await save(null, 'Second')).refusal).toBeDefined()
    expect((await save('1', 'Renamed')).refusal).toBeUndefined()
    expect((await panel.post(() => admin.deleteRecord(panel.path, 'accounts', panel.path, '1'))).refusal).toBeDefined()
    expect((await panel.post(() => admin.bulkRecords(panel.path, 'accounts', 'delete', ['1']))).refusal).toBeDefined()

    await panel.confirm({ method: 'password', password: PASSWORD })
    await save(null, 'Second')
    await panel.post(() => admin.deleteRecord(panel.path, 'accounts', panel.path, '1'))

    const { rows } = await panel.store.list({ page: 1, perPage: 10, filters: {} } as never, {} as never)

    expect(rows.map((row) => row.name)).toEqual(['Second'])
  })

  test('is refused at startup where nothing could ask, or it is misspelt', () => {
    expect(() => setUp({}, { auth: undefined, login: undefined, register: undefined, signInLimit: undefined })).toThrow(
      'give definePanel auth',
    )
    expect(() => setUp({ confirmIdentity: ['remove'] })).toThrow("a list of 'create', 'update' and 'delete'")
  })
})

describe('the dialog', () => {
  beforeAll(() => {
    GlobalRegistrator.register({ url: 'https://example.test/' })
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  })

  afterAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
    await GlobalRegistrator.unregister()
  })

  const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)))
  const dialog = () => document.querySelector<HTMLElement>('[role=alertdialog]')
  const button = (label: string) =>
    [...dialog()!.querySelectorAll('button')].find((each) => each.textContent === label) as HTMLButtonElement
  const refused = {
    serverError: english.identityNeeded,
    refusal: { confirmIdentity: { password: true, code: false, passkey: false } },
  }

  async function drawn(children: (confirmed: () => boolean) => Promise<React.ReactNode>) {
    const { createRoot } = await import('react-dom/client')
    const { ConfirmIdentity } = await import('../src/shadcn/confirm-identity.js')
    const { PressMessages } = await import('../src/shadcn/messages.js')
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    let confirmed = false
    const inside = await children(() => confirmed)

    await act(async () =>
      root.render(
        <PressMessages messages={english}>
          {inside}
          <ConfirmIdentity
            action={async (form) => {
              if (form.get('password') !== PASSWORD) return { validationErrors: { password: ['Wrong.'] } }

              confirmed = true

              return {}
            }}
          />
        </PressMessages>,
      ),
    )

    return {
      host,
      async done() {
        await act(async () => root.unmount())
        host.remove()
      },
    }
  }

  async function say(password: string) {
    const input = dialog()!.querySelector<HTMLInputElement>('input[name=password]')!

    await act(async () => {
      input.value = password
    })
    await act(async () => button('Confirm').click())
    await wait(100)
  }

  test('runs what was refused once they have said who they are, and not if they leave', async () => {
    const { useRun } = await import('../src/shadcn/refused.js')
    let runs = 0
    let closed = 0
    let done = 0
    let go = () => {}

    function Row() {
      const [, run] = useRun()

      go = () =>
        run(
          async () => (runs++ % 2 === 0 ? refused : {}),
          () => closed++,
          () => done++,
        )

      return null
    }

    const page = await drawn(async () => <Row />)

    await act(async () => go())
    await wait(50)
    expect(closed).toBe(1)

    await say('wrong')
    expect(dialog()?.textContent).toContain('Wrong.')
    expect(runs).toBe(1)

    await say(PASSWORD)
    await wait(300)
    expect([runs, done]).toEqual([2, 1])
    expect(dialog()).toBeNull()

    await act(async () => go())
    await wait(50)
    await act(async () => button('Cancel').click())
    await wait(300)
    expect([runs, done]).toEqual([3, 1])
    expect(dialog()).toBeNull()

    await page.done()
  })

  test('sends a form again as it was filled in', async () => {
    const { ResourceForm } = await import('../src/shadcn/resource-form.js')
    const sent: unknown[] = []
    const page = await drawn(async (confirmed) => (
      <ResourceForm
        action={async (form: FormData) => {
          sent.push(form.get('name'))

          return confirmed() ? {} : refused
        }}
        fields={fieldsOf(z.object({ name: z.string() }), {})}
        values={{ name: 'Payouts' }}
        submit="Create"
        cancel="/"
      />
    ))

    await act(async () => page.host.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
    await wait(100)
    // happy-dom's requestSubmit throws without a submitter, where a browser submits.
    page.host.querySelector('form')!.requestSubmit = function () {
      this.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    }
    await say(PASSWORD)
    await wait(100)
    expect(sent).toEqual(['Payouts', 'Payouts'])

    await page.done()
  })
})
