/**
 * The build's side of declared actions (action.ts, ActionStanding): an export
 * of a "use server" module nobody declared fails the build, naming it, and a
 * bundle that has one anyway answers it as an action that does not exist.
 *
 * Built in a child process, as tailwind.test.ts builds: one plugin-rsc build
 * per process (goHost.ts), and this one is meant to fail.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
const made: string[] = []

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

function scratch(prefix: string): string {
  mkdirSync(join(packageRoot, '.tmp'), { recursive: true })

  const dir = mkdtempSync(join(packageRoot, '.tmp', prefix))

  made.push(dir)

  return dir
}

const client = JSON.stringify(join(packageRoot, 'src/action.ts'))

function buildApp(
  actions: string,
  host?: { manifest: object; page: string },
  outDir?: (buildDir: string) => string,
): { exitCode: number | null; out: string; buildDir: string } {
  const app = scratch('declared-app-')
  const buildDir = scratch('declared-')

  if (host) writeFileSync(join(buildDir, 'rsc-host.json'), JSON.stringify(host.manifest))

  mkdirSync(join(app, 'app'), { recursive: true })
  writeFileSync(
    join(app, 'app/layout.tsx'),
    'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
  )
  writeFileSync(
    join(app, 'app/page.tsx'),
    host?.page ??
      `import * as actions from '../actions'
export default function P() { return <main>{Object.keys(actions).length}</main> }
`,
  )
  writeFileSync(join(app, 'actions.ts'), actions)
  writeFileSync(
    join(buildDir, 'vite.rsc.config.mjs'),
    `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}

export default { plugins: [rscKit({ sourceDir: process.env.FIXTURE_SOURCE_DIR })] }
`,
  )

  const proc = Bun.spawnSync(['bun', join(packageRoot, 'src/build-rsc-vite.ts')], {
    cwd: packageRoot,
    env: {
      ...process.env,
      RSC_PROJECT_ROOT: buildDir,
      FIXTURE_SOURCE_DIR: app,
      RSC_OUT_DIR: outDir ? outDir(buildDir) : buildDir,
      RSC_VITE_CONFIG: join(buildDir, 'vite.rsc.config.mjs'),
    },
  })

  return { exitCode: proc.exitCode, out: proc.stdout.toString() + proc.stderr.toString(), buildDir }
}

/** The id the bundle registered an export under. */
function actionId(buildDir: string, exportName: string): string {
  const rsc = join(buildDir, 'dist/rsc')
  const assets = join(rsc, 'assets')
  const files = [
    ...readdirSync(rsc)
      .filter((f) => f.endsWith('.js'))
      .map((f) => join(rsc, f)),
    ...(existsSync(assets) ? readdirSync(assets).map((f) => join(assets, f)) : []),
  ]

  for (const file of files) {
    const match = readFileSync(file, 'utf-8').match(
      new RegExp(`registerServerReference\\([^,]+,\\s*"([^"]+)",\\s*"${exportName}"\\)`),
    )

    if (match) return `${match[1]}#${exportName}`
  }

  throw new Error(`no server reference for ${exportName}`)
}

describe('an export nobody declared', () => {
  test('fails the build, named with its file, and is answered as unknown if it ships anyway', () => {
    const { exitCode, out, buildDir } = buildApp(`'use server'

import { createActionClient } from ${client}

const open = createActionClient().public()

export const subscribe = open.handler(async () => ({ ok: true }))

export async function getSession(id: string) {
  return { id, secret: 'the session' }
}
`)

    expect(exitCode).not.toBe(0)
    expect(out).toContain('not declared an action')
    // Relative to the project root, which here sits beside the source.
    expect(out).toMatch(/getSession \([^)]*actions\.ts\)/)
    expect(out).not.toMatch(/^\s+subscribe \(/m)

    // The bundle was written before the check. Loaded in a process of its
    // own, the undeclared export is not an action and the declared one is.
    const bundle = join(buildDir, 'dist/rsc/index.js')
    const probe = `
const engine = await import(${JSON.stringify(bundle)})
const call = async (id) => {
  try {
    // Posted to the page that imports the module, as the browser posts it.
    const { stream } = await engine.handleAction(id, '[]', 'text/plain', { component: 'app/page', props: {}, layouts: ['app/layout'], loadings: [], parallelSlots: {} })
    return await new Response(stream).text()
  } catch (error) {
    return error.unknownAction ? 'unknown' : 'threw ' + error.message
  }
}
console.log(JSON.stringify({
  undeclared: await call(${JSON.stringify(actionId(buildDir, 'getSession'))}),
  declared: await call(${JSON.stringify(actionId(buildDir, 'subscribe'))}),
}))
`
    const ran = Bun.spawnSync(['bun', '-e', probe], { cwd: buildDir, env: { ...process.env, NODE_ENV: 'production' } })
    const lines = ran.stdout.toString().trim().split('\n')
    const answer = JSON.parse(lines[lines.length - 1]!) as { undeclared: string; declared: string }

    expect(answer.undeclared).toBe('unknown')
    expect(answer.declared).toContain('"ok":true')
    expect(ran.stderr.toString()).toContain('is not declared an action, so it was answered as unknown')
  }, 180_000)
})

describe('an inline "use server" function', () => {
  test('fails the build by the name it was written with, and says to move it into a module', () => {
    const { exitCode, out } = buildApp(
      `'use server'

import { createActionClient } from ${client}

export const subscribe = createActionClient().public().handler(async () => ({ ok: true }))
`,
      {
        manifest: { functions: [], actions: {}, standings: {} },
        page: `export default function P() {
  async function rename(form: FormData) {
    'use server'
    console.log(form.get('name'))
  }

  return <form action={rename}><input name="name" /></form>
}
`,
      },
    )

    expect(exitCode).not.toBe(0)
    expect(out).toMatch(/rename, an inline "use server" function \([^)]*page\.tsx\)/)
    expect(out).toContain('move it into a "use server" module')
    expect(out).not.toContain('$$hoist')
  }, 180_000)
})

describe('actions that are all declared', () => {
  test('build, and the public ones are listed', () => {
    const { exitCode, out } = buildApp(`'use server'

import { createActionClient } from ${client}

const signedIn = createActionClient().use(async ({ next }) => next({ ctx: { user: 'ada' } }))
const open = createActionClient().public()

export const save = signedIn.handler(async ({ ctx }) => ctx.user)
export const subscribe = open.handler(async () => ({ ok: true }))
`)

    expect(out).not.toContain('not declared an action')
    expect(exitCode).toBe(0)
    expect(out).toMatch(/1 public, callable by anyone: subscribe \([^)]*actions\.ts\)/)
  }, 180_000)
})

describe("a backend's actions", () => {
  test('stand as its manifest says, by their own names', () => {
    const { exitCode, out } = buildApp(`'use server'\nexport {}\n`, {
      manifest: {
        actions: { contact: { send: 'Contact.send' }, orders: { cancel: 'Orders.cancel' } },
        functions: ['Contact.send', 'Orders.cancel'],
        standings: { 'Contact.send': 'public', 'Orders.cancel': 'guarded' },
      },
      page: `import { send } from '../server-actions/contact'
import { cancel } from '../server-actions/orders'
export default function P() { return <main>{String(!!send && !!cancel)}</main> }
`,
    })

    expect(out).not.toContain('not declared an action')
    expect(exitCode).toBe(0)
    expect(out).toContain('1 public, callable by anyone: Contact.send (backend)')
  }, 180_000)
})

describe('createTestApp', () => {
  test('lists every action with its standing, and probes the guarded ones as a stranger', () => {
    const { exitCode, out, buildDir } = buildApp(
      `'use server'

import { createActionClient, refuse } from ${client}
import { cookies } from ${JSON.stringify(join(packageRoot, 'src/request.ts'))}

const open = createActionClient().public()
// Refuses a caller with no session: what a stranger should meet.
const signedIn = createActionClient().use(async ({ next }) => {
  if (!(await cookies()).get('session')) refuse('Sign in first.', undefined, { status: 401 })
  return next({ ctx: {} })
})
// Checks nothing: a stranger gets through.
const leaky = createActionClient().use(async ({ next }) => next({ ctx: {} }))
// Reads an argument that a probe never has: a crash, not a refusal.
const careless = createActionClient().use(async ({ args, next }) => {
  ;(args as unknown as string[]).includes('x')
  return next({ ctx: {} })
})

let ran = 0

export const subscribe = open.handler(async () => ({ ok: true }))
export const save = signedIn.handler(async () => { ran++; return ran })
export const sloppy = leaky.handler(async () => { ran++; return ran })
export const fragile = careless.handler(async () => { ran++; return ran })
export const bodyRan = open.handler(async () => ran)
`,
      {
        manifest: {
          actions: { orders: { cancel: 'Orders.cancel' }, contact: { send: 'Contact.send' } },
          functions: ['Orders.cancel', 'Contact.send'],
          standings: { 'Orders.cancel': 'guarded', 'Contact.send': 'public' },
        },
        page: `import * as actions from '../actions'
import { cancel } from '../server-actions/orders'
import { send } from '../server-actions/contact'
export default function P() { return <main>{Object.keys(actions).length + String(!!cancel && !!send)}</main> }
`,
      },
      (buildDir) => join(buildDir, '.rsc-kit'),
    )

    expect(out).not.toContain('not declared an action')
    expect(exitCode).toBe(0)

    // In a process of its own: the bundle is a second plugin-rsc build.
    const script = `
const { createTestApp, hostReply } = await import(${JSON.stringify(join(packageRoot, 'src/testing.ts'))})
const app = await createTestApp({
  root: ${JSON.stringify(buildDir)},
  build: false,
  host: {
    // A backend action whose guard turns a stranger away.
    'Orders.cancel': ({ headers }) => (headers.get('cookie') ? true : hostReply.unauthenticated()),
  },
})
const actions = await app.actions()
const probe = await app.anonymous()
console.log(JSON.stringify({ actions, probe }))
`
    const ran = Bun.spawnSync(['bun', '-e', script], { cwd: buildDir, env: { ...process.env, NODE_ENV: 'production' } })
    const lines = ran.stdout.toString().trim().split('\n')
    const answer = JSON.parse(lines[lines.length - 1]!) as {
      actions: { name: string; file: string; standing: string; input: boolean; args: boolean }[]
      probe: { passed: string[]; refused: string[]; errored: string[] }
    }

    const byName = Object.fromEntries(answer.actions.map((a) => [a.name, a]))

    expect(byName.subscribe).toMatchObject({ standing: 'public', input: false, args: false })
    expect(byName.save).toMatchObject({ standing: 'guarded' })
    expect(byName['Orders.cancel']).toEqual({
      name: 'Orders.cancel',
      file: 'backend',
      standing: 'guarded',
      input: false,
      args: false,
    })
    expect(byName['Contact.send']).toMatchObject({ file: 'backend', standing: 'public' })
    expect(
      answer.actions
        .filter((a) => a.standing === 'public')
        .map((a) => a.name)
        .sort(),
    ).toEqual(['Contact.send', 'bodyRan', 'subscribe'])

    expect(answer.probe.passed).toEqual(['sloppy'])
    expect(answer.probe.refused.sort()).toEqual(['Orders.cancel', 'save'])
    expect(answer.probe.errored).toEqual(['fragile'])
  }, 180_000)
})
