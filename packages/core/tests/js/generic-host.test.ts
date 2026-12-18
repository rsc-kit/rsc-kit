/**
 * The plugin is published on its own, so it must assume no particular backend.
 *
 * Laravel's conventions — a `route.php` beside a page, a `laravel-rsc` import
 * prefix, `resources/js/rsc`, `bootstrap/rsc` — belong to a Laravel app's own
 * config, where it names them. None may be a default here, or the plugin
 * quietly only fits one host.
 */

import { describe, expect, test } from 'bun:test'
import { SourceMap } from 'node:module'
import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('generic-host.test.ts')

const packageRoot = join(import.meta.dir, '../..')

/**
 * The package's .tmp, created if it is not there.
 *
 * mkdtemp does not make parents, and a clean checkout has no .tmp — so
 * whichever test file ran first used to create it as a side effect, and
 * reordering them turned that into ENOENT on CI and nowhere else.
 */
function tmpRoot(): string {
  const dir = join(packageRoot, '.tmp')

  mkdirSync(dir, { recursive: true })

  return dir
}

/** Run the plugin's config hook and return what it contributed. */
/** The plugin, made: where a manifest it cannot read is refused. */
function rscKitFor(options: Record<string, unknown>): unknown {
  return require('../../src/vite').rscKit(options as never)
}

async function configFor(options: Record<string, unknown>): Promise<any> {
  const { rscKit } = await import('../../src/vite')
  const plugins = rscKit(options as never) as any[]
  const plugin = plugins.find((p) => p.name === 'rsc-kit')

  return plugin.config({}, { command: 'build', mode: 'production' })
}

describe('the plugin source', () => {
  const source = readFileSync(join(packageRoot, 'src/vite.ts'), 'utf-8')

  test('names no backend-specific file convention', () => {
    // route.php was Laravel's marker for dynamic props. The plugin knows no
    // such file, by that name or by one a host gives it.
    expect(source).not.toContain("'route.php'")
    expect(source).not.toContain('route.rb')
  })

  test('defaults no import prefix to a particular package', () => {
    expect(source).not.toContain('laravel-rsc')
  })

  test('defaults no path to a backend layout', () => {
    for (const laravelism of ['resources/js/rsc', 'bootstrap/rsc', 'public/build/rsc-vite']) {
      expect(source).not.toContain(`'${laravelism}'`)
    }
  })
})

describe('a host that passes nothing', () => {
  test("leaves the runtime's own modules to the runtime", async () => {
    // `import { SQL } from 'bun'` in a server module is the runtime's, like
    // `node:fs`. Bundled, the build under Node has nothing to resolve it to
    // and fails on a page it will never render there; left as an import, the
    // process that has it provides it. Both server environments, not the
    // browser's, where such an import is a mistake worth failing on.
    const root = mkdtempSync(join(tmpRoot(), 'host-'))
    mkdirSync(join(root, 'src/app'), { recursive: true })
    writeFileSync(join(root, 'src/app/page.tsx'), 'export default function P() { return null }')
    const config = await configFor({ projectRoot: root })
    const has = (env: string) =>
      (config.environments[env].build.rollupOptions.external as (string | RegExp)[]).some(
        (e) => e === 'bun' || (e instanceof RegExp && e.test('bun:sqlite')),
      )

    expect(has('rsc')).toBe(true)
    expect(has('ssr')).toBe(true)
    expect(config.environments.client.build.rollupOptions.external).toBeUndefined()
  })

  test('never names a client chunk after a "use server" module', async () => {
    // A "use server" file reaches the browser as a proxy that keeps the file's
    // identity, and the bundler can name a chunk after it - shared client
    // code merged in, and public/assets holds `auth-actions-….js` full of UI
    // components. Nothing leaked, but a name that says so is a bug. The hook
    // is the client build's chunk naming; without a plugin table in scope it
    // is Vite's default, and with one (a port's build was the check) a chunk
    // named for a server module is called `client-…`.
    const root = mkdtempSync(join(tmpRoot(), 'host-'))
    mkdirSync(join(root, 'src/app'), { recursive: true })
    writeFileSync(join(root, 'src/app/page.tsx'), 'export default function P() { return null }')
    const config = await configFor({ projectRoot: root })
    const name = config.environments.client.build.rollupOptions.output.chunkFileNames

    expect(typeof name).toBe('function')
    expect(name({ name: 'Icon', facadeModuleId: '/app/Icon.tsx', moduleIds: ['/app/Icon.tsx'] })).toBe(
      'assets/[name]-[hash].js',
    )
  })

  test('builds from src/app into dist/client and .rsc-kit', () => {
    // Inside the package so the fixture resolves react/vite from node_modules,
    // the way a real project resolves its own.
    const app = mkdtempSync(join(tmpRoot(), 'generic-'))

    mkdirSync(join(app, 'src/app'), { recursive: true })
    writeFileSync(
      join(app, 'src/app/layout.tsx'),
      'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
    )
    writeFileSync(join(app, 'src/app/page.tsx'), 'export default function P() { return <main>hi</main> }\n')
    writeFileSync(join(app, 'package.json'), '{"name":"generic-app"}\n')
    writeFileSync(
      join(app, 'vite.config.mjs'),
      `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}\n` +
        'export default { plugins: [rscKit()] }\n',
    )

    const proc = Bun.spawnSync(['bun', join(packageRoot, 'src/build-rsc-vite.ts')], {
      cwd: packageRoot,
      env: {
        ...process.env,
        RSC_PROJECT_ROOT: app,
        RSC_VITE_CONFIG: join(app, 'vite.config.mjs'),
        RSC_PACKAGE_DIR: join(packageRoot, 'src'),
        // Deliberately no RSC_OUT_DIR, and no sourceDir in the config: the
        // plugin's own defaults are what is under test.
        RSC_OUT_DIR: '',
      },
    })

    expect(proc.exitCode).toBe(0)
    expect(readdirSync(join(app, 'dist/client/assets')).some((f) => f.endsWith('.js'))).toBe(true)
    expect(readdirSync(join(app, '.rsc-kit/dist'))).toContain('rsc')

    rmSync(app, { recursive: true, force: true })
  }, 180_000)
})

describe('an option a host driving the build once passed', () => {
  const REMOVED = ['interceptManifestFile', 'routeConfig', 'packageAlias', 'devOrigin', 'staticPayloads']

  const appRoot = () => {
    const root = mkdtempSync(join(tmpRoot(), 'removed-'))
    mkdirSync(join(root, 'src', 'app'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default function P() { return null }')

    return root
  }

  test.each(REMOVED)('%s is refused by name, with what to do instead', async (option) => {
    // Vite does not typecheck a config, so one still passing the option would
    // build as if it had not: the page a route config held back is stored,
    // the import an alias answered resolves to nothing.
    const root = appRoot()

    await expect(configFor({ projectRoot: root, [option]: 'x' })).rejects.toThrow(
      new RegExp(`${option} is no longer an option of rscKit\\(\\)\\.\\n\\n  ${option}: remove it`),
    )

    rmSync(root, { recursive: true, force: true })
  })

  test('several are named together', async () => {
    const root = appRoot()

    await expect(
      configFor({ projectRoot: root, packageAlias: '@rsc-kit/core', devOrigin: 'http://localhost:5173' }),
    ).rejects.toThrow(/packageAlias, devOrigin are no longer an option/)

    rmSync(root, { recursive: true, force: true })
  })

  test('the environment variables that spelled them are not read', () => {
    const source =
      readFileSync(join(packageRoot, 'src/vite.ts'), 'utf-8') +
      readFileSync(join(packageRoot, 'src/build-rsc-vite.ts'), 'utf-8')

    for (const name of [
      'RSC_INTERCEPT_MANIFEST',
      'RSC_ROUTE_CONFIG_FILE',
      'RSC_ROUTE_CONFIG_PATTERN',
      'RSC_PACKAGE_ALIAS',
      'RSC_DEV_ORIGIN',
      'RSC_STATIC_PAYLOADS',
      'RSC_EXPORT_PATH',
      'RSC_SOURCE_DIR',
      'RSC_WATCH',
      'RSC_DEV ',
      "RSC_DEV'",
    ]) {
      expect(source).not.toContain(name)
    }
  })
})

describe('what the build produces', () => {
  test('a server build leaves the header doing the work', async () => {
    const root = mkdtempSync(join(tmpRoot(), 'output-'))
    mkdirSync(join(root, 'src', 'app'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default function P() { return null }')

    const config = await configFor({ projectRoot: root })

    // Nothing bundled at the top level for a server build; the environments
    // carry their entries. What is there is the bundler's own reporting.
    expect(config.build?.rollupOptions?.input).toBeUndefined()
    expect(Object.keys(config.build?.rollupOptions ?? {})).toEqual(['checks'])
    rmSync(root, { recursive: true, force: true })
  })

  test('an export build decides for itself that payloads need urls', async () => {
    // There is no server to read a header on a static host, so the client has
    // to be built asking for a file. The build knows that; nothing has to tell
    // it, and nothing else has to agree with it.
    const root = mkdtempSync(join(tmpRoot(), 'output-'))
    mkdirSync(join(root, 'src', 'app'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default function P() { return null }')

    await configFor({ projectRoot: root, output: 'export', exportPath: 'out' })

    const manifest = JSON.parse(readFileSync(join(root, '.rsc-kit', 'routes.json'), 'utf-8'))

    expect(manifest.build).toEqual({
      output: 'export',
      exportPath: 'out',
      payloadName: 'index.rsc',
      // No metadataBase and no hosts option: every host is the site's own.
      hosts: [],
      // On unless the app says otherwise.
      identify: true,
      backendPaths: [],
    })

    rmSync(root, { recursive: true, force: true })
  })

  test('only an export hands the browser a route table, and the code that reads one', async () => {
    // A server compares the chains and answers in a header, so its client
    // never matches a url against a route - and the matching is not in the
    // runtime: createViteRscApp does not import it, the export's entry does.
    // Before the app starts, since the page's own chain is the first question.
    const root = mkdtempSync(join(tmpRoot(), 'output-'))
    mkdirSync(join(root, 'src', 'app'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default function P() { return null }')

    const entryOf = () => readFileSync(join(root, '.rsc-kit', '.gen', 'entry.browser.tsx'), 'utf-8')

    await configFor({ projectRoot: root })

    expect(entryOf()).not.toContain('staticRoutes')
    expect(entryOf()).not.toContain('setStaticRoutes')
    expect(entryOf()).toContain('{"staticPayloads":null,')

    await configFor({ projectRoot: root, output: 'export', exportPath: 'out' })

    const exported = entryOf()

    expect(exported).toMatch(/import \{ setStaticRoutes \} from ".*\/js\/staticRoutes"/)
    expect(exported).toContain('setStaticRoutes([{"segments":[],"layouts":[]}])')
    expect(exported).toContain('{"staticPayloads":"index.rsc",')
    expect(exported.indexOf('setStaticRoutes([')).toBeLessThan(exported.indexOf('createViteRscApp(document'))

    rmSync(root, { recursive: true, force: true })
  })

  test('the build tells the runtime which features the app has, as literals a bundler folds', async () => {
    // The client runtime drops what it does for a service worker and for
    // subdomains from an app with neither (updateStore.ts, navigate.ts). It
    // can only do that on a literal: `false`, and `null` - an empty array is
    // truthy, and with [] every app shipped the placing.
    const root = mkdtempSync(join(tmpRoot(), 'output-'))
    mkdirSync(join(root, 'src', 'app'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default function P() { return null }')

    const plain = await configFor({ projectRoot: root })

    expect(plain.define.__RSC_OFFLINE__).toBe('false')
    expect(plain.define.__RSC_SUBDOMAINS__).toBe('null')

    mkdirSync(join(root, 'src', 'app', 'merchant'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'merchant', 'page.tsx'), 'export default function P() { return null }')

    const both = await configFor({ projectRoot: root, offline: true, subdomains: ['merchant'], hosts: ['shop.test'] })

    expect(both.define.__RSC_OFFLINE__).toBe('true')
    expect(both.define.__RSC_SUBDOMAINS__).toBe('["merchant"]')

    rmSync(root, { recursive: true, force: true })
  })

  test('a second start leaves generated files it would not change alone', async () => {
    // A build run beside a dev server in the same project rewrote the
    // entries the server was running from, unchanged, and the server reloaded
    // mid-render - an agent that builds to check its work did it every time.
    const root = mkdtempSync(join(tmpRoot(), 'output-'))
    mkdirSync(join(root, 'src', 'app'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default function P() { return null }')

    await configFor({ projectRoot: root })

    const generated = [
      join(root, '.rsc-kit', '.gen', 'entry.rsc.tsx'),
      join(root, '.rsc-kit', '.gen', 'entry.ssr.tsx'),
      join(root, '.rsc-kit', '.gen', 'entry.browser.tsx'),
      join(root, '.rsc-kit', 'routes.json'),
    ]
    const past = new Date(Date.now() - 60_000)

    for (const file of generated) utimesSync(file, past, past)

    await configFor({ projectRoot: root })

    for (const file of generated) expect(statSync(file).mtimeMs).toBe(past.getTime())

    // And one that would change is still written.
    mkdirSync(join(root, 'src', 'app', 'about'))
    writeFileSync(join(root, 'src', 'app', 'about', 'page.tsx'), 'export default function A() { return null }')

    await configFor({ projectRoot: root })

    expect(readFileSync(join(root, '.rsc-kit', 'routes.json'), 'utf-8')).toContain('/about')

    rmSync(root, { recursive: true, force: true })
  })

  test('a server build says so, and asks for no payload filename', async () => {
    const root = mkdtempSync(join(tmpRoot(), 'output-'))
    mkdirSync(join(root, 'src', 'app'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default function P() { return null }')

    await configFor({ projectRoot: root })

    const manifest = JSON.parse(readFileSync(join(root, '.rsc-kit', 'routes.json'), 'utf-8'))

    expect(manifest.build.output).toBe('server')
    expect(manifest.build.payloadName).toBe('')

    rmSync(root, { recursive: true, force: true })
  })
})

describe('what the app imports but nobody writes', () => {
  function appWith(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpRoot(), 'host-'))

    for (const [path, contents] of Object.entries(files)) {
      mkdirSync(join(root, path, '..'), { recursive: true })
      writeFileSync(join(root, path), contents)
    }

    return root
  }

  test('renders the host functions as ordinary imports, one module per class', async () => {
    // The app writes `import * as todos from './server-actions/todos'`, then
    // todos.add, and never names the transport. Discovery belongs to the
    // host - these are its functions - but the modules land beside the app's
    // source, and that path is the build's.
    const root = appWith({ 'src/app/page.tsx': 'export default function P() { return null }' })

    await configFor({
      projectRoot: root,
      hostActions: {
        todos: { add: 'Todos.add', remove: 'Todos.remove' },
        'billing/invoices': { create: 'Invoices.create' },
      },
      hostStandings: { 'Todos.add': 'guarded', 'Todos.remove': 'guarded', 'Invoices.create': 'guarded' },
    })

    const module = readFileSync(join(root, 'src', 'server-actions', 'todos.ts'), 'utf-8')

    expect(module).toStartWith('// @generated')
    expect(module).toContain('\n"use server";\n')
    expect(module).toContain('export async function add(...args: unknown[]) {')
    expect(module).toContain('"Todos.add"')
    expect(module).toContain('export async function remove')
    // A class in a folder is a module in the same folder.
    expect(readFileSync(join(root, 'src', 'server-actions', 'billing', 'invoices.ts'), 'utf-8')).toContain(
      'export async function create',
    )

    rmSync(root, { recursive: true, force: true })
  })

  test('an __invoke is the default export, and a reserved name is still its own', async () => {
    const root = appWith({ 'src/app/page.tsx': 'export default function P() { return null }' })

    await configFor({
      projectRoot: root,
      hostActions: { 'send-invite': { default: 'SendInvite' }, orders: { delete: 'Orders.delete', new: 'Orders.new' } },
      hostStandings: { SendInvite: 'guarded', 'Orders.delete': 'guarded', 'Orders.new': 'guarded' },
    })

    const invite = readFileSync(join(root, 'src', 'server-actions', 'send-invite.ts'), 'utf-8')
    const orders = readFileSync(join(root, 'src', 'server-actions', 'orders.ts'), 'utf-8')

    // Named after the module, so a stack trace says which.
    expect(invite).toContain('async function sendInvite(...args: unknown[]) {')
    expect(invite).toContain('export { sendInvite as default };')
    expect(orders).toContain('async function _delete(...args: unknown[]) {')
    expect(orders).toContain('export { _delete as delete, _new as new };')

    const calls: unknown[][] = []
    ;(globalThis as any).rpc = async (...args: unknown[]) => (calls.push(args), 'ok')

    const sent = await import(join(root, 'src', 'server-actions', 'send-invite.ts'))
    const removed = await import(join(root, 'src', 'server-actions', 'orders.ts'))

    await sent.default('a@b.co')
    await removed.delete(7)

    expect(calls).toEqual([
      ['SendInvite', 'a@b.co'],
      ['Orders.delete', 7],
    ])

    delete (globalThis as any).rpc
    rmSync(root, { recursive: true, force: true })
  })

  test('the actions the old way are named, not read as modules', async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host.json': JSON.stringify({ actions: { ordersCreate: 'Orders.create' }, functions: ['Orders.create'] }),
    })

    await expect(configFor({ projectRoot: root })).rejects.toThrow(/the old way .* update the backend's adapter/)

    rmSync(root, { recursive: true, force: true })
  })

  test("the command that answers a build's calls is the manifest's, with the arguments it names", async () => {
    const { buildCallsCommand } = await import('../../src/vite')
    const command = ['php', 'artisan', 'rsc:host-manifest']

    expect(buildCallsCommand({ command }, ['--calls'])?.command).toEqual([...command, '--calls'])
    expect(buildCallsCommand({ command, cwd: '/srv/api' }, ['--calls'])?.cwd).toBe('/srv/api')
    expect(buildCallsCommand({ command, calls: ['./api', '-calls'] }, ['--calls'])?.command).toEqual([
      './api',
      '-calls',
    ])

    // A backend that says nothing, one told not to be asked, one with no command.
    expect(buildCallsCommand({ command }, null)).toBeNull()
    expect(buildCallsCommand({ command, calls: false }, ['--calls'])).toBeNull()
    expect(buildCallsCommand(undefined, ['--calls'])).toBeNull()
  })

  test('a page may await rpc() above every boundary where the build can ask, and not where it cannot', async () => {
    const root = appWith({
      'src/app/page.tsx': "export default async function P() { return <p>{String(await rpc('Posts.count'))}</p> }",
    })
    const writing = (manifest: object) => ({
      command: [
        process.execPath,
        '-e',
        `require('fs').writeFileSync('rsc-host.json', ${JSON.stringify(JSON.stringify(manifest))})`,
      ],
    })
    const manifest = { actions: {}, functions: ['Posts.count'] }

    await expect(configFor({ projectRoot: root, hostManifest: writing(manifest) })).rejects.toThrow(
      'blocks before it can paint',
    )
    await configFor({ projectRoot: root, hostManifest: writing({ ...manifest, calls: ['--calls'] }) })
    await expect(
      configFor({
        projectRoot: root,
        hostManifest: { ...writing({ ...manifest, calls: ['--calls'], extra: 1 }), calls: false },
      }),
    ).rejects.toThrow('blocks before it can paint')

    rmSync(root, { recursive: true, force: true })
  })

  test('a manifest whose "calls" is not a list of arguments is refused', () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host.json': JSON.stringify({ actions: {}, functions: [], calls: '--calls' }),
    })

    expect(() => rscKitFor({ projectRoot: root })).toThrow('"calls" must be the arguments')

    rmSync(root, { recursive: true, force: true })
  })

  test("an old manifest the backend's command is about to rewrite is not refused", async () => {
    // Upgrading: rsc-host.json is still the old shape when the plugin is made,
    // and the command that replaces it runs a moment later.
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host.json': JSON.stringify({ actions: { ordersCreate: 'Orders.create' }, functions: ['Orders.create'] }),
    })
    const write = `require('fs').writeFileSync('rsc-host.json', JSON.stringify({ actions: { orders: { create: 'Orders.create' } }, functions: ['Orders.create'], standings: { 'Orders.create': 'guarded' } }))`

    await configFor({ projectRoot: root, hostManifest: { command: [process.execPath, '-e', write] } })

    expect(readFileSync(join(root, 'src', 'server-actions', 'orders.ts'), 'utf-8')).toContain(
      'export async function create',
    )

    rmSync(root, { recursive: true, force: true })
  })

  test('a module the backend no longer has is removed, and a file the app wrote is not', async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'src/server-actions.generated.ts':
        '"use server";\n// @generated — do not edit.\nexport async function ordersCreate() {}',
      'src/server-actions/gone.ts': '// @generated — do not edit.\n"use server";\nexport async function stale() {}',
      'src/server-actions/old/deep.ts': '// @generated — do not edit.\n"use server";\nexport async function stale() {}',
      'src/server-actions/mine.ts': '"use server";\nexport async function mine() {}',
    })

    await configFor({
      projectRoot: root,
      hostActions: { orders: { create: 'Orders.create' } },
      hostStandings: { 'Orders.create': 'guarded' },
    })

    expect(existsSync(join(root, 'src', 'server-actions.generated.ts'))).toBe(false)
    expect(existsSync(join(root, 'src', 'server-actions', 'gone.ts'))).toBe(false)
    expect(existsSync(join(root, 'src', 'server-actions', 'old'))).toBe(false)
    expect(existsSync(join(root, 'src', 'server-actions', 'mine.ts'))).toBe(true)
    expect(existsSync(join(root, 'src', 'server-actions', 'orders.ts'))).toBe(true)

    // In the way of one the backend has: named, not written over.
    await expect(
      configFor({
        projectRoot: root,
        hostActions: { mine: { go: 'Mine.go' } },
        hostStandings: { 'Mine.go': 'public' },
      }),
    ).rejects.toThrow(/is the app's/)

    // And one with no standing is not written at all.
    await expect(
      configFor({ projectRoot: root, hostActions: { orders: { create: 'Orders.create' } } }),
    ).rejects.toThrow(/rscKit\(\{ hostStandings \}\) has no standing for Orders.create/)

    rmSync(root, { recursive: true, force: true })
  })

  test('reads the actions and the function names from rsc-host.json, and types rpc() with the names', async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host.json': JSON.stringify({
        actions: { orders: { create: 'Orders.create' } },
        standings: { 'Orders.create': 'guarded' },
        functions: ['Orders.recent', 'Orders.create', '__rsc.middleware'],
      }),
    })

    await configFor({ projectRoot: root })

    expect(readFileSync(join(root, 'src', 'server-actions', 'orders.ts'), 'utf-8')).toContain(
      'export async function create',
    )

    const types = readFileSync(join(root, '.rsc-kit', 'rsc-env.d.ts'), 'utf-8')

    // Sorted, and without the engine's reserved guard call.
    expect(types).toContain('type RscHostFunction =\n  | "Orders.create"\n  | "Orders.recent";')
    expect(types).toContain('declare function rpc<T = unknown>(name: RscHostFunction, ...args: unknown[]): Promise<T>;')

    rmSync(root, { recursive: true, force: true })
  })

  test('an action the backend described is indexed for the browser, and only then does the entry look', async () => {
    const schema = { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host.json': JSON.stringify({
        actions: { signup: { store: 'Signup.store', update: 'Signup.update' } },
        standings: { 'Signup.store': 'guarded', 'Signup.update': 'public' },
        functions: ['Signup.store', 'Signup.update'],
        schemas: { 'Signup.store': { schema, messages: { name: { required: 'The name field is required.' } } } },
      }),
    })

    const { rscKit } = await import('../../src/vite')
    const plugins = rscKit({ projectRoot: root } as never) as any[]

    await plugins.find((p) => p.name === 'rsc-kit').config({}, { command: 'build', mode: 'production' })

    const entry = readFileSync(join(root, '.rsc-kit', '.gen', 'entry.browser.tsx'), 'utf-8')

    expect(entry).toContain('setFormSchemas(() => import("virtual:rsc-kit/form-schemas"))')

    const schemas = plugins.find((p) => p.name === 'rsc-kit:form-schemas')
    const index = schemas.load(schemas.resolveId('virtual:rsc-kit/form-schemas'))

    // The stub itself, so the browser holds the same reference a form does;
    // and only the export with a schema.
    expect(index).toContain(join(root, 'src', 'server-actions', 'signup.ts'))
    expect(index).toContain('[__s0["store"], () => import("virtual:rsc-kit/form-schema/Signup.store")]')
    expect(index).not.toContain('update')

    const chunk = schemas.load(schemas.resolveId('virtual:rsc-kit/form-schema/Signup.store'))

    expect(JSON.parse(chunk.replace('export default ', ''))).toEqual({
      schema,
      messages: { name: { required: 'The name field is required.' } },
    })

    rmSync(root, { recursive: true, force: true })
  })

  test('an app whose backend described nothing has the entry it had', async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host.json': JSON.stringify({
        actions: { signup: { store: 'Signup.store' } },
        standings: { 'Signup.store': 'guarded' },
        functions: ['Signup.store'],
        schemas: [],
      }),
    })

    await configFor({ projectRoot: root })

    expect(readFileSync(join(root, '.rsc-kit', '.gen', 'entry.browser.tsx'), 'utf-8')).not.toContain('formSchemas')

    rmSync(root, { recursive: true, force: true })
  })

  test.each([
    [{ 'Nope.store': { schema: {} } }, 'not one of the backend'],
    [{ 'Signup.store': { schema: 'object' } }, 'must be { schema'],
    [{ 'Signup.store': { schema: {}, messages: { name: { required: 3 } } } }, 'must map a field'],
    [['Signup.store'], 'must map a function name'],
  ])('a schema the browser could not check is refused: %j', (schemas, message) => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host.json': JSON.stringify({
        actions: { signup: { store: 'Signup.store' } },
        standings: { 'Signup.store': 'guarded' },
        functions: ['Signup.store'],
        schemas,
      }),
    })

    expect(() => rscKitFor({ projectRoot: root })).toThrow(message)

    rmSync(root, { recursive: true, force: true })
  })

  test('a function that says where it is written is what the editor goes to', async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'app/Rsc/LoginPage.php':
        '<?php\n\nnamespace App\\Rsc;\n\nclass LoginPage\n{\n    public function props(): array { return []; }\n}\n',
      'rsc-host.json': JSON.stringify({
        functions: ['Closure.only', 'LoginPage.props', 'Orders.find', 'Orders.recent'],
        types: {
          'LoginPage.props': { params: [] },
          'Closure.only': { params: [] },
          'Orders.find': { params: [] },
          'Orders.recent': { params: [] },
        },
        sources: {
          'LoginPage.props': { file: 'app/Rsc/LoginPage.php', line: 7, name: 'App\\Rsc\\LoginPage::props' },
          'Orders.recent': { file: 'app/Rsc/Orders.php', line: 40 },
          'Orders.find': { file: 'app/Rsc/Orders.php', line: 12 },
          // Nowhere to go: left out, and not a reason to fail.
          'Closure.only': { file: 'routes/web.php', line: 0 },
        },
      }),
    })

    await configFor({ projectRoot: root })

    const types = readFileSync(join(root, '.rsc-kit', 'rsc-env.d.ts'), 'utf-8')

    expect(types).toContain(
      '/** App\\Rsc\\LoginPage::props in app/Rsc/LoginPage.php */\ndeclare function rpc<T = void>(name: "LoginPage.props")',
    )
    expect(types).toContain('//# sourceMappingURL=rsc-env.d.ts.map')
    expect(types).not.toContain('routes/web.php')

    // Read by the same decoder TypeScript's positions come from, not by eye.
    const map = new SourceMap(JSON.parse(readFileSync(join(root, '.rsc-kit', 'rsc-env.d.ts.map'), 'utf-8')))
    const lines = types.split('\n')
    const goesTo = (name: string) => {
      const line = lines.findIndex((l) => l.startsWith('declare function rpc') && l.includes(`"${name}"`))
      const entry = map.findEntry(line, lines[line]!.indexOf('rpc')) as {
        originalSource?: string
        originalLine?: number
        generatedLine?: number
      }

      return entry.generatedLine === line ? [entry.originalSource, entry.originalLine! + 1] : null
    }

    expect(goesTo('LoginPage.props')).toEqual(['../app/Rsc/LoginPage.php', 7])
    expect(goesTo('Orders.find')).toEqual(['../app/Rsc/Orders.php', 12])
    expect(goesTo('Orders.recent')).toEqual(['../app/Rsc/Orders.php', 40])
    expect(goesTo('Closure.only')).toBeNull()

    // A backend that stops saying leaves no map behind to go to.
    writeFileSync(
      join(root, 'rsc-host.json'),
      JSON.stringify({ functions: ['LoginPage.props'], types: { 'LoginPage.props': { params: [] } } }),
    )
    await configFor({ projectRoot: root })

    expect(existsSync(join(root, '.rsc-kit', 'rsc-env.d.ts.map'))).toBe(false)
    expect(readFileSync(join(root, '.rsc-kit', 'rsc-env.d.ts'), 'utf-8')).not.toContain('sourceMappingURL')

    rmSync(root, { recursive: true, force: true })
  })

  test('without function names, rpc() takes any string', async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host.json': JSON.stringify({ actions: [] }),
    })

    await configFor({ projectRoot: root })

    expect(readFileSync(join(root, '.rsc-kit', 'rsc-env.d.ts'), 'utf-8')).toContain('(name: string, ...args')

    rmSync(root, { recursive: true, force: true })
  })

  test('the old rsc-host-actions.json is refused, naming its replacement', async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host-actions.json': '{}',
    })

    expect(() => rscKitFor({ projectRoot: root })).toThrow('rsc-host.json')

    rmSync(root, { recursive: true, force: true })
  })

  test("hostManifest runs the backend's command first, and a build fails when it does", async () => {
    const root = appWith({ 'src/app/page.tsx': 'export default function P() { return null }' })
    const write = `require('fs').writeFileSync('rsc-host.json', JSON.stringify({ actions: { ping: { it: 'Ping.it' } }, functions: ['Ping.it'], standings: { 'Ping.it': 'guarded' } }))`

    await configFor({ projectRoot: root, hostManifest: { command: [process.execPath, '-e', write] } })

    expect(readFileSync(join(root, '.rsc-kit', 'rsc-env.d.ts'), 'utf-8')).toContain('| "Ping.it";')
    expect(readFileSync(join(root, 'src', 'server-actions', 'ping.ts'), 'utf-8')).toContain('function it')

    await expect(
      configFor({ projectRoot: root, hostManifest: { command: [process.execPath, '-e', 'process.exit(3)'] } }),
    ).rejects.toThrow('manifest command failed')

    rmSync(root, { recursive: true, force: true })
  })

  test('a typed backend function is typed in rpc() and in its stub, which sends a form as its fields', async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host.json': JSON.stringify({
        actions: { orders: { create: 'Orders.create' } },
        standings: { 'Orders.create': 'guarded' },
        functions: ['Orders.create', 'Orders.recent', 'Legacy.read'],
        types: {
          'Orders.create': {
            params: [{ $ref: '#/defs/NewOrder' }],
            result: { $ref: '#/defs/Order' },
          },
          'Orders.recent': {
            params: [{ anyOf: [{ type: 'integer' }, { type: 'null' }] }],
            optional: 1,
            result: { type: 'array', items: { $ref: '#/defs/Order' } },
          },
        },
        defs: {
          NewOrder: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              qty: { type: 'integer' },
              gift: { type: 'boolean' },
              tags: { type: 'array', items: { type: 'string' } },
            },
            required: ['name', 'qty'],
          },
          Order: {
            type: 'object',
            properties: {
              id: { type: 'integer' },
              note: { type: 'string' },
              status: { type: 'string', enum: ['open', 'closed'] },
            },
            required: ['id'],
          },
        },
      }),
    })

    await configFor({ projectRoot: root })

    const types = readFileSync(join(root, '.rsc-kit', 'rsc-env.d.ts'), 'utf-8')

    expect(types).toContain('interface NewOrder { name: string; qty: number; gift?: boolean; tags?: Array<string> }')
    expect(types).toContain('status?: "open" | "closed"')
    expect(types).toContain(
      'declare function rpc<T = Array<RscHost.Order>>(name: "Orders.recent", arg1?: number | null): Promise<T>;',
    )
    // A name with no type keeps the untyped call.
    expect(types).toContain('  | "Legacy.read";')

    const stub = readFileSync(join(root, 'src', 'server-actions', 'orders.ts'), 'utf-8')

    expect(stub).toContain('export async function create(arg1: RscHost.NewOrder): Promise<HostResult<RscHost.Order>>;')
    // The form overload names the struct's fields, so a form's action closes error() to them.
    expect(stub).toContain(
      'export function create(form: FormFields<"name" | "qty" | "gift" | "tags" | `tags.${number}`>): Promise<void> & Promise<HostResult<RscHost.Order>>;',
    )

    // Run it: a form becomes the first parameter, coerced by its schema.
    const calls: unknown[][] = []
    ;(globalThis as any).rpc = async (...args: unknown[]) => (calls.push(args), { id: 1 })

    const module = await import(join(root, 'src', 'server-actions', 'orders.ts'))
    const form = new FormData()

    form.append('name', 'crate')
    form.append('qty', '3')
    form.append('tags', 'a')
    form.append('tags', 'b')
    form.append('$ACTION_ID_x', '')

    // Answered as an action built on the client is: the value is the data.
    expect(await module.create(form)).toEqual({ data: { id: 1 } })
    await module.create({ name: 'direct', qty: 1 })

    expect(calls[0]).toEqual(['Orders.create', { name: 'crate', qty: 3, tags: ['a', 'b'], gift: false }])
    expect(calls[1]).toEqual(['Orders.create', { name: 'direct', qty: 1 }])

    delete (globalThis as any).rpc
    rmSync(root, { recursive: true, force: true })
  })

  // `func(ctx, team string, in NewApp)`: the team is not the form's. Bound with
  // stub.bind(null, team), React calls the action with (team, formData), and the form
  // fills the parameter it lands on - the struct - not the first.
  test("a team-scoped stub takes a form after its bound arguments, and names the struct's fields", async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'rsc-host.json': JSON.stringify({
        actions: { apps: { create: 'Apps.create' } },
        standings: { 'Apps.create': 'guarded' },
        functions: ['Apps.create'],
        types: {
          'Apps.create': {
            params: [{ type: 'string' }, { $ref: '#/defs/NewApp' }],
            optional: 0,
            result: { type: 'string' },
          },
        },
        defs: {
          NewApp: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              replicas: { type: 'integer' },
              repo: { type: 'object', properties: { url: { type: 'string' } } },
            },
          },
        },
      }),
    })

    await configFor({ projectRoot: root })

    const stub = readFileSync(join(root, 'src', 'server-actions', 'apps.ts'), 'utf-8')

    // Typed, positional.
    expect(stub).toContain(
      'export async function create(arg1: string, arg2: RscHost.NewApp): Promise<HostResult<string>>;',
    )
    // The overload bind() reads is last: the leading parameter, then the form.
    expect(stub).toContain(
      'export function create(arg1: string, form: FormFields<"name" | "replicas" | "repo" | "repo.url">): Promise<void> & Promise<HostResult<string>>;',
    )

    const calls: unknown[][] = []
    ;(globalThis as any).rpc = async (...args: unknown[]) => (calls.push(args), 'ok')

    const module = await import(join(root, 'src', 'server-actions', 'apps.ts'))
    const form = new FormData()

    form.append('name', 'blog')
    form.append('replicas', '2')
    form.append('$ACTION_REF_1', '')

    // What React calls after stub.bind(null, 'team-1'): the bound argument, then the form.
    await module.create.bind(null, 'team-1')(form)
    // Called directly, as before.
    await module.create('team-1', { name: 'direct', replicas: 1 })

    expect(calls[0]).toEqual(['Apps.create', 'team-1', { name: 'blog', replicas: 2 }])
    expect(calls[1]).toEqual(['Apps.create', 'team-1', { name: 'direct', replicas: 1 }])

    delete (globalThis as any).rpc
    rmSync(root, { recursive: true, force: true })
  })

  test('typegen --check names a committed manifest the backend has moved on from, and changes nothing', async () => {
    const root = mkdtempSync(join(tmpRoot(), 'check-'))
    const manifest = (functions: string[]) => JSON.stringify({ actions: {}, functions })

    mkdirSync(join(root, 'src', 'app'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default function P() { return null }')
    writeFileSync(join(root, 'package.json'), '{"type":"module"}')
    // The backend, as far as the build can tell: a command that writes the manifest.
    writeFileSync(join(root, 'backend.json'), manifest(['Orders.recent', 'Orders.find']))
    writeFileSync(
      join(root, 'vite.config.mjs'),
      `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}\n` +
        `export default { plugins: [rscKit({ projectRoot: ${JSON.stringify(root)}, hostManifest: { command: [${JSON.stringify(process.execPath)}, '-e', "require('fs').copyFileSync('backend.json', 'rsc-host.json')"] } })] }\n`,
    )

    const { typegen } = await import('../../src/typegen')

    // Written, as an app would commit it.
    await typegen(root)
    expect(await typegen(root, true)).toEqual([])

    // Lines move with every edit in the backend. Not stale: nothing the app
    // is built from changed.
    writeFileSync(
      join(root, 'backend.json'),
      JSON.stringify({
        ...JSON.parse(manifest(['Orders.recent', 'Orders.find'])),
        sources: { 'Orders.find': { file: 'orders.go', line: 9 } },
      }),
    )
    expect(await typegen(root, true)).toEqual([])

    // The backend gains a function; what is committed is now stale.
    writeFileSync(join(root, 'backend.json'), manifest(['Orders.recent', 'Orders.find', 'Orders.cancel']))
    const committed = readFileSync(join(root, 'rsc-host.json'), 'utf-8')
    const stale = (await typegen(root, true)).map((f) => f.slice(root.length + 1))

    expect(stale).toContain('rsc-host.json')
    expect(stale).toContain('.rsc-kit/rsc-env.d.ts')
    // And put back as it was: a check changes nothing.
    expect(readFileSync(join(root, 'rsc-host.json'), 'utf-8')).toBe(committed)

    rmSync(root, { recursive: true, force: true })
  }, 120_000)

  // A dev server holds the app's lock, and an agent or CI runs a typecheck
  // beside it. typegen is no second dev server: it writes the types and
  // returns, rather than waiting - forever - for the server to stop.
  test('typegen beside a running dev server writes the types and returns, and leaves its lock alone', async () => {
    const root = mkdtempSync(join(tmpRoot(), 'beside-'))

    mkdirSync(join(root, 'src', 'app', 'orders'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default function P() { return null }')
    writeFileSync(join(root, 'src', 'app', 'orders', 'page.tsx'), 'export default function P() { return null }')
    writeFileSync(join(root, 'package.json'), '{"type":"module"}')
    writeFileSync(
      join(root, 'vite.config.mjs'),
      `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}\n` +
        `export default { plugins: [rscKit({ projectRoot: ${JSON.stringify(root)} })] }\n`,
    )

    // The dev server: a live process that is not this one.
    const lock = join(root, 'node_modules', '.vite', 'rsc-kit-dev.json')
    const held = JSON.stringify({ pid: process.ppid, url: 'http://localhost:5173' })

    mkdirSync(join(root, 'node_modules', '.vite'), { recursive: true })
    writeFileSync(lock, held)

    const { typegen } = await import('../../src/typegen')
    const waited = await Promise.race([
      typegen(root).then(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 20_000)),
    ])

    expect(waited).toBe(false)
    expect(readFileSync(join(root, '.rsc-kit', 'rsc-routes.d.ts'), 'utf-8')).toContain('/orders')
    expect(readFileSync(lock, 'utf-8')).toBe(held)

    rmSync(root, { recursive: true, force: true })
  }, 60_000)

  test('make:form takes the name rpc() uses, and imports the action from its class module', async () => {
    const root = mkdtempSync(join(tmpRoot(), 'form-'))
    const manifest = {
      actions: {
        contact: { send: 'Contact.send' },
        orders: { delete: 'Orders.delete' },
        'send-invite': { default: 'SendInvite' },
      },
      standings: { 'Contact.send': 'public', 'Orders.delete': 'guarded', SendInvite: 'guarded' },
      functions: ['Contact.send', 'Orders.delete', 'SendInvite'],
    }

    mkdirSync(join(root, 'src', 'app'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default function P() { return null }')
    writeFileSync(join(root, 'package.json'), '{"type":"module"}')
    writeFileSync(join(root, 'backend.json'), JSON.stringify(manifest))
    writeFileSync(
      join(root, 'vite.config.mjs'),
      `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}\n` +
        `export default { plugins: [rscKit({ projectRoot: ${JSON.stringify(root)}, hostManifest: { command: [${JSON.stringify(process.execPath)}, '-e', "require('fs').copyFileSync('backend.json', 'rsc-host.json')"] } })] }\n`,
    )

    const { makeForm } = await import('../../src/typegen')
    const read = async (action: string) => readFileSync(await makeForm(root, action), 'utf-8')

    // The form is contact, so the action keeps its own name, send.
    const contact = await read('Contact.send')

    expect(contact).toContain("import { send } from '../server-actions/contact'")
    expect(contact).toContain('export const contact = defineBlueprint({')
    expect(contact).toContain('actions: { create: send },')

    // A word JavaScript keeps is imported under another.
    expect(await read('Orders.delete')).toContain("import { delete as deleteAction } from '../server-actions/orders'")
    // An __invoke is the module's default.
    expect(await read('SendInvite')).toContain("import sendInviteAction from '../server-actions/send-invite'")

    await expect(makeForm(root, 'contactSend')).rejects.toThrow('It has: Contact.send, Orders.delete, SendInvite.')

    rmSync(root, { recursive: true, force: true })
  }, 120_000)

  test('every module imports the one hostAction, and only the types its stubs name', async () => {
    const root = appWith({ 'src/app/page.tsx': 'export default function P() { return null }' })

    await configFor({
      projectRoot: root,
      hostActions: { a: { default: 'A' }, b: { save: 'B.save', drop: 'B.drop' } },
      hostStandings: { A: 'public', 'B.save': 'guarded', 'B.drop': 'guarded' },
    })

    for (const module of ['a', 'b']) {
      const stub = readFileSync(join(root, 'src', 'server-actions', module + '.ts'), 'utf-8')

      expect(stub.startsWith('// @generated')).toBe(true)
      expect(stub).toContain(
        '"use server";\n\nimport { hostAction, markHostAction } from "@rsc-kit/core/internal/form-args";',
      )
      expect(stub).not.toContain('function hostAction')
      // Nothing described, so no stub names a type; an unused import fails
      // an app that typechecks with noUnusedLocals.
      expect(stub).not.toContain('import type')
    }

    rmSync(root, { recursive: true, force: true })
  })

  test('an export a comment or a string mentions is not one the entry imports', async () => {
    const root = appWith({
      'src/app/layout.tsx':
        '// export const viewport changes it.\nexport const metadata = { title: "x" }\n' +
        'export default function L({ children }: any) { return <html><body>{children}</body></html> }',
      'src/app/page.tsx':
        '/* export async function generateMetadata() {} */\nexport type metadata = string\n' +
        'const t = "export const viewport = 1"\nexport default function P() { return t }',
      'src/app/listed/page.tsx':
        'const meta = { title: "y" }\nfunction generateMetadata() { return meta }\n' +
        'export { meta as viewport, generateMetadata, type X }\ntype X = 1\nexport default function P() { return null }',
      'src/instrumentation.ts': '// export function shutdown() {} if you need one\nexport async function register() {}',
    })

    await configFor({ projectRoot: root })

    const entry = readFileSync(join(root, '.rsc-kit', '.gen', 'entry.rsc.tsx'), 'utf-8')
    const meta = (name: string) =>
      entry.match(new RegExp(`"${name}": \\{ ((?:static|generate|viewport): .*) \\},`))?.[1] ?? null

    expect(meta('app/layout')).toMatch(/^static: \w+\.metadata$/)
    expect(meta('app/page')).toBeNull()
    expect(meta('app/listed/page')).toMatch(/^generate: \S+\.generateMetadata, viewport: \S+\.viewport$/)
    expect(entry).toContain('register as __instrumentation_register')
    expect(entry).not.toContain('shutdown as __instrumentation_shutdown')

    rmSync(root, { recursive: true, force: true })
  })

  test('calls the global the host said it installs', async () => {
    // A renamed global is invisible at build time: the stub goes on calling
    // the old name and only the browser finds out. One name, one place.
    const root = appWith({ 'src/app/page.tsx': 'export default function P() { return null }' })

    await configFor({
      projectRoot: root,
      hostGlobal: 'callHost',
      hostActions: { a: { default: 'A' } },
      hostStandings: { A: 'public' },
    })

    expect(readFileSync(join(root, 'src', 'server-actions', 'a.ts'), 'utf-8')).toContain(
      'return await hostAction("callHost", "A", args, []);',
    )
    expect(readFileSync(join(root, '.rsc-kit', 'rsc-env.d.ts'), 'utf-8')).toContain(
      'declare function callHost<T = unknown>',
    )

    rmSync(root, { recursive: true, force: true })
  })

  test('writes the routes it found as a type the app can be checked against', async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'src/app/orders/page.tsx': 'export default function P() { return null }',
      'src/app/posts/[slug]/page.tsx': 'export default function P() { return null }',
      'src/app/docs/[...path]/page.tsx': 'export default function P() { return null }',
    })

    await configFor({ projectRoot: root })

    const types = readFileSync(join(root, '.rsc-kit', 'rsc-routes.d.ts'), 'utf-8')

    expect(types).toContain('"/"')
    expect(types).toContain('"/orders"')
    expect(types).toContain('"/posts/[slug]"')
    expect(types).toContain('"/docs/[...path]"')

    // Without a top-level export this is an ambient module declaration, which
    // *replaces* @rsc-kit/core/routes instead of augmenting it — Route and
    // route() vanish from it and nothing says why.
    expect(types).toContain('export {}')

    rmSync(root, { recursive: true, force: true })
  })

  test("writes the backend's prefixes as a type, so a link to one needs no cast", async () => {
    const root = appWith({ 'src/app/page.tsx': 'export default function P() { return null }' })

    await configFor({ projectRoot: root, backendPaths: ['/gitlab', '/auth/'] })

    const types = readFileSync(join(root, '.rsc-kit', 'rsc-routes.d.ts'), 'utf-8')

    expect(types).toContain('interface RegisterBackend {')
    expect(types).toContain('| "/gitlab"')
    expect(types).toContain('| "/auth"')

    rmSync(root, { recursive: true, force: true })
  })

  test('a dynamic backend path is typed as any string there, left out of the proxy list, and refuses a page it covers', async () => {
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'src/app/login/page.tsx': 'export default function P() { return null }',
    })

    await configFor({ projectRoot: root, backendPaths: ['/auth', '/login/[provider]'] })

    expect(readFileSync(join(root, '.rsc-kit', 'rsc-routes.d.ts'), 'utf-8')).toContain('| `/login/${string}`')
    expect(JSON.parse(readFileSync(join(root, '.rsc-kit', 'routes.json'), 'utf-8')).build.backendPaths).toEqual([
      '/auth',
    ])

    // What the server entry tests a url with, as it was written into it.
    const entry = readFileSync(join(root, '.rsc-kit', '.gen', 'entry.rsc.tsx'), 'utf-8')
    const written = /const BACKEND_PATHS: RegExp\[\] = (\[.*\])\.map/.exec(entry)
    const paths = (JSON.parse(written![1]) as string[]).map((source) => new RegExp(source))
    const toBackend = (url: string) => paths.some((path) => path.test(url))

    expect(toBackend('/login/google/callback')).toBe(true)
    expect(toBackend('/auth')).toBe(true)
    expect(toBackend('/login')).toBe(false)
    expect(toBackend('/authors')).toBe(false)

    const covered = appWith({
      'src/app/login/page.tsx': 'export default function P() { return null }',
      'src/app/login/forgot/page.tsx': 'export default function P() { return null }',
    })

    await expect(configFor({ projectRoot: covered, backendPaths: ['/login/[provider]'] })).rejects.toThrow(
      'takes /login/forgot',
    )

    rmSync(root, { recursive: true, force: true })
    rmSync(covered, { recursive: true, force: true })
  })

  // For a proxy in front, which sends these straight to the backend instead of
  // through the renderer. [] when none, so "none" reads apart from "too old".
  test("lists the backend's prefixes in routes.json, and [] when none is named", async () => {
    const named = appWith({ 'src/app/page.tsx': 'export default function P() { return null }' })

    await configFor({ projectRoot: named, backendPaths: ['/gitlab', '/auth/'] })
    expect(JSON.parse(readFileSync(join(named, '.rsc-kit', 'routes.json'), 'utf-8')).build.backendPaths).toEqual([
      '/gitlab',
      '/auth',
    ])

    const none = appWith({ 'src/app/page.tsx': 'export default function P() { return null }' })

    await configFor({ projectRoot: none })
    expect(JSON.parse(readFileSync(join(none, '.rsc-kit', 'routes.json'), 'utf-8')).build.backendPaths).toEqual([])

    rmSync(named, { recursive: true, force: true })
    rmSync(none, { recursive: true, force: true })
  })

  test('and writes nothing as a type when none is named', async () => {
    const root = appWith({ 'src/app/page.tsx': 'export default function P() { return null }' })

    await configFor({ projectRoot: root })

    expect(readFileSync(join(root, '.rsc-kit', 'rsc-routes.d.ts'), 'utf-8')).toContain('paths: never')

    rmSync(root, { recursive: true, force: true })
  })

  test('a route group is not part of the url, so it is not part of the type', async () => {
    // app/(marketing)/promo answers /promo. Listing the group would make the
    // one href that works fail to compile.
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'src/app/(marketing)/promo/page.tsx': 'export default function P() { return null }',
    })

    await configFor({ projectRoot: root })

    const types = readFileSync(join(root, '.rsc-kit', 'rsc-routes.d.ts'), 'utf-8')

    expect(types).toContain('| "/promo"')
    expect(types).not.toContain('| "/(marketing)')
    // The group is in the file's path, and the search map imports the page by
    // its path - that is the one place it belongs.
    expect(types).toContain('"/promo": SearchExportOf<typeof import("../src/app/(marketing)/promo/page")>')

    rmSync(root, { recursive: true, force: true })
  })

  test('a deleted route stops being a valid href', async () => {
    // Rewritten every build like the other generated files: a stale union is a
    // link that compiles to a 404.
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      '.rsc-kit/rsc-routes.d.ts': 'declare module "@rsc-kit/core/routes" { interface Register { routes: "/gone" } }',
    })

    await configFor({ projectRoot: root })

    expect(readFileSync(join(root, '.rsc-kit', 'rsc-routes.d.ts'), 'utf-8')).not.toContain('/gone')

    rmSync(root, { recursive: true, force: true })
  })

  test('the only switch is internal, for a host that drives the build itself', async () => {
    // There is no public option: a page that must not be stored says
    // `await connection()`. A host driving the build from PHP prerenders
    // afterwards with paths only it knows, and watch mode has nothing to
    // store, so the environment carries the switch for those two.
    const root = appWith({ 'src/app/page.tsx': 'export default function P() { return null }' })

    process.env.RSC_PRERENDER = '0'

    try {
      await configFor({ projectRoot: root })

      expect(existsSync(join(root, '.rsc-kit', 'static'))).toBe(false)
    } finally {
      delete process.env.RSC_PRERENDER
    }

    rmSync(root, { recursive: true, force: true })
  })

  test('leaves no stubs behind for a host that has no functions', async () => {
    // A JS host answers its own calls. Kept, these would name targets nothing
    // is listening for.
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'src/server-actions/orders.ts': '// @generated — do not edit.\n"use server";\nexport async function stale() {}',
    })

    await configFor({ projectRoot: root })

    expect(existsSync(join(root, 'src', 'server-actions'))).toBe(false)

    rmSync(root, { recursive: true, force: true })
  })
})

describe("a backend's file beside a page", () => {
  test('is not in the route table', async () => {
    // The table once carried the path of a host's route config, and of each
    // one above it. Nothing reads them: a guard is a middleware.ts.
    const root = mkdtempSync(join(tmpRoot(), 'cfgman-'))

    mkdirSync(join(root, 'src/app'), { recursive: true })
    writeFileSync(join(root, 'src/app/page.tsx'), 'export default function P() { return null }')
    writeFileSync(join(root, 'src/app/route.php'), '<?php return 1;')

    await configFor({ projectRoot: root })

    const manifest = JSON.parse(readFileSync(join(root, '.rsc-kit', 'routes.json'), 'utf-8'))

    expect(manifest.routes[0]).not.toHaveProperty('config')
    expect(manifest.routes[0]).not.toHaveProperty('ancestorConfigs')

    rmSync(root, { recursive: true, force: true })
  })
})

describe('routes that declare their own urls', () => {
  test('are recognised however the export is written', async () => {
    // An app may write it as a const arrow, or plain (not async) — both are
    // valid exports of the same thing. A scan that only matches `export async
    // function` records nothing, the manifest says the route declares no urls,
    // and it is quietly left out of the build with nothing to say why.
    const root = mkdtempSync(join(tmpRoot(), 'params-'))

    mkdirSync(join(root, 'src/app/a/[id]'), { recursive: true })
    mkdirSync(join(root, 'src/app/b/[id]'), { recursive: true })
    mkdirSync(join(root, 'src/app/c/[id]'), { recursive: true })

    writeFileSync(
      join(root, 'src/app/a/[id]/page.tsx'),
      'export async function generateStaticParams() { return [] }\nexport default function P() { return null }',
    )
    writeFileSync(
      join(root, 'src/app/b/[id]/page.tsx'),
      'export const generateStaticParams = () => []\nexport default function P() { return null }',
    )
    writeFileSync(
      join(root, 'src/app/c/[id]/page.tsx'),
      'export function generateStaticParams() { return [] }\nexport default function P() { return null }',
    )

    await configFor({ projectRoot: root })

    const manifest = JSON.parse(readFileSync(join(root, '.rsc-kit', 'routes.json'), 'utf-8'))
    const declared = manifest.routes
      .filter((r: any) => r.staticParams)
      .map((r: any) => r.component)
      .sort()

    expect(declared).toEqual(['app/a/[id]/page', 'app/b/[id]/page', 'app/c/[id]/page'])

    rmSync(root, { recursive: true, force: true })
  })
})

describe('the ambient types this package ships', () => {
  test('declare what the engine owns, and not what a host owns', () => {
    // The split, now that the metadata types are imported rather than ambient:
    // this package owns them in metadata.ts, and a host owns the global it
    // installs — whose name only the host knows, since it configures it.
    //
    // Nothing ambient is shipped for them any more. The build writes only what
    // it must: the host global, the route union, and the engine module. A type
    // that can be imported is imported.
    const metadata = readFileSync(join(packageRoot, 'src/metadata.ts'), 'utf-8')

    expect(metadata).toContain('export interface Metadata')
    expect(metadata).toContain('export type GenerateMetadata')
    expect(metadata).not.toContain('declare function rpc')

    // The index signature is what made `titel` legal and left an editor with
    // nothing to suggest. Custom tags go under `other` instead.
    expect(metadata).not.toContain('[key: string]:')
    expect(metadata).toContain('other?: Record<')
  })
})

describe('what a JavaScript host is generated', () => {
  /**
   * Build a host with no backend and hand back its three generated entries.
   *
   * The plugin writes these into the app, so they are the exact surface a
   * pure-JS project ends up compiling — the place a backend idea would show up
   * if one leaked.
   */
  function entriesForAHostWithNoBackend(): Record<string, string> {
    const app = mkdtempSync(join(tmpRoot(), 'js-host-'))

    mkdirSync(join(app, 'src/app'), { recursive: true })
    writeFileSync(
      join(app, 'src/app/layout.tsx'),
      'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
    )
    writeFileSync(join(app, 'src/app/page.tsx'), 'export default function P() { return <main>hi</main> }\n')
    // `type: module`, because every real app has it — the scaffolder writes it
    // and so does every framework template. Without it Vite emits index.mjs
    // while @vitejs/plugin-rsc still writes `import('../ssr/index.js')` into
    // the bundle, and the app cannot render HTML at all. That went unnoticed
    // here for as long as the build had nothing that imported what it produced.
    writeFileSync(join(app, 'package.json'), '{"name":"js-host-app","type":"module"}\n')
    // RSC_PRERENDER=0, because this app is here to be read and not to run —
    // there is no react() in its plugins and no React in its node_modules, so
    // rendering it throws on the first jsxDEV call. The test wants the three
    // generated entry files, which are written either way.
    //
    // It used to prerender without saying so and got away with it: the step
    // looked for the rsc bundle at a path this build does not use, found
    // nothing, and returned. Now that it renders when asked, an app that
    // cannot render has to say so.
    writeFileSync(
      join(app, 'vite.config.mjs'),
      `import { rscKit } from ${JSON.stringify(join(packageRoot, 'src/vite.ts'))}\n` +
        'export default { plugins: [rscKit()] }\n',
    )

    const proc = Bun.spawnSync(['bunx', 'vite', 'build', '--config', join(app, 'vite.config.mjs')], {
      cwd: app,
      // The internal switches: this app is here to be read, not to run, so it
      // neither prerenders nor needs the nitro() a real build is refused without. And a
      // production build, said explicitly: bun test sets NODE_ENV=test, the
      // child inherits it, and the plugin refuses a build that is not a
      // production one - correctly, since it could not have rendered.
      env: { ...process.env, RSC_PRERENDER: '0', RSC_WITHOUT_NITRO: '1', NODE_ENV: 'production' },
    })

    expect(proc.exitCode).toBe(0)

    // outDir defaults to .rsc-kit for a host that configures nothing, and the
    // entries land in its .gen — asserting the path is part of the point.
    const gen = join(app, '.rsc-kit/.gen')
    const entries = Object.fromEntries(
      readdirSync(gen)
        .filter((f) => f.startsWith('entry.'))
        .map((f) => [f, readFileSync(join(gen, f), 'utf-8')]),
    )

    rmSync(app, { recursive: true, force: true })

    return entries
  }

  test('carries nothing shaped like a backend it does not have', () => {
    // A JavaScript host IS the backend. There is nothing to authenticate to,
    // nothing to hand an unmatched url to, and no adapter's vocabulary that
    // belongs in its entries — not in the code, and not in the comments, which
    // are copied verbatim into the app and teach whoever reads them.
    const entries = entriesForAHostWithNoBackend()

    expect(Object.keys(entries)).toHaveLength(3)

    for (const [name, source] of Object.entries(entries)) {
      for (const forbidden of [
        // The dev fall-through and its wire protocol.
        'FALLBACK_ORIGIN',
        'FALLBACK_MARKER',
        'PROXIED_MARKER',
        'x-forwarded-host',
        'x-rsc-renderer-fallback',
        'x-rsc-proxied-by-backend',
        // Any adapter's vocabulary.
        'Laravel',
        'artisan',
        'trustProxies',
        'php(',
        'PHP',
      ]) {
        expect(`${name}: ${source}`).not.toContain(forbidden)
      }
    }
  }, 180_000)

  test('still answers 404 itself, rather than reaching for a backend', () => {
    // The point of emitting nothing is that the handler is smaller, not that
    // it behaves differently — a url nothing owns is still this server's 404.
    const entries = entriesForAHostWithNoBackend()

    // Through notFound(), which renders the app's not-found.tsx when there is
    // one and answers the plain string when there is not. Either way it is
    // this server answering rather than a backend being asked.
    expect(entries['entry.rsc.tsx']).toContain('if (answer) return answer')
    expect(entries['entry.rsc.tsx']).toContain('return await notFound(request)')
    expect(entries['entry.rsc.tsx']).toContain("new Response('Not found', { status: 404 })")
  }, 180_000)
})

/**
 * A setting that is read and then ignored is worse than one that is refused.
 *
 * Nitro publishes the browser assets and serves them from its own root. Set
 * assetsUrl alongside it and the markup asks for the app's prefix while Nitro
 * answers at its own: every asset 404s, every page still renders, and the
 * result is an unstyled document that never hydrates with nothing logged.
 * Measured on the docs app before this existed.
 */
describe('options that were removed', () => {
  const build = (options: Record<string, unknown>) => async () => {
    const { rscKit } = await import('../../src/vite')
    const root = mkdtempSync(join(tmpRoot(), 'assets-'))

    mkdirSync(join(root, 'src', 'app'), { recursive: true })
    writeFileSync(join(root, 'src', 'app', 'page.tsx'), 'export default () => null')

    return rscKit({ projectRoot: root, ...options } as never)
  }

  // All three described a build layout that no longer exists. Read and ignored
  // is the worst of the options: assetsUrl set against Nitro put a prefix in
  // the markup that nothing answered, so every asset 404'd while every page
  // still rendered — unstyled, never hydrating, nothing logged.
  test('refuses an assetsUrl', async () => {
    await expect(build({ assetsUrl: '/build/rsc-vite/' })()).rejects.toThrow(/no longer an option/)
  })

  test('refuses an assetsDir', async () => {
    await expect(build({ assetsDir: 'public/build/rsc-vite' })()).rejects.toThrow(/\.output\/public/)
  })

  test('names both when it finds both', async () => {
    await expect(build({ assetsDir: 'x', assetsUrl: '/x/' })()).rejects.toThrow(
      /assetsDir and assetsUrl are no longer an option/,
    )
  })

  // `nitro` is not among them. It is gone from the type, and Nitro is the only
  // build there is — so a config still passing `nitro: true` is asking for
  // exactly what it gets, and refusing it would break a working app to demand
  // a value that changes nothing.
  test('says nothing about a leftover nitro flag', async () => {
    await expect(build({ nitro: true })()).resolves.toBeDefined()
  })
})

// plugin-react compiles JSX against NODE_ENV, and the server bundles resolve
// React's production build regardless, so a build that is not a production
// build renders nothing - every route fails with React's message about a
// message omitted in production. Vite honours NODE_ENV from a .env file, and
// the scaffold itself once wrote NODE_ENV=development into .env.example.
describe('a development build is refused before it can fail', () => {
  async function resolved(root: string, over: Record<string, unknown> = {}) {
    const { rscKit } = await import('../../src/vite')
    const plugins = rscKit({ projectRoot: root } as never) as any[]
    const plugin = plugins.find((p) => p.name === 'rsc-kit')

    return () =>
      plugin.configResolved({
        command: 'build',
        mode: 'production',
        isProduction: false,
        envDir: root,
        build: {},
        // Nitro present, so the only refusal left to reach is NODE_ENV's.
        plugins: [{ name: 'nitro:main' }],
        ...over,
      })
  }

  test('names the .env file and line that set NODE_ENV', async () => {
    const root = mkdtempSync(join(tmpRoot(), 'dev-build-'))
    mkdirSync(join(root, 'src/app'), { recursive: true })
    writeFileSync(join(root, '.env'), 'APP_NAME=x\nNODE_ENV=development\n')

    const run = await resolved(root)

    expect(run).toThrow(
      new RegExp(`NODE_ENV=development is set in ${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/\\.env:2`),
    )
    expect(run).toThrow(/jsxDEV/)

    rmSync(root, { recursive: true, force: true })
  })

  test('the later env file wins, as it does for Vite', async () => {
    const root = mkdtempSync(join(tmpRoot(), 'dev-build-'))
    mkdirSync(join(root, 'src/app'), { recursive: true })
    writeFileSync(join(root, '.env'), 'NODE_ENV=production\n')
    writeFileSync(join(root, '.env.local'), '# local\nNODE_ENV=development\n')

    const run = await resolved(root)

    expect(run).toThrow(/\.env\.local:2/)

    rmSync(root, { recursive: true, force: true })
  })

  test('with no file to blame, it blames the environment or --mode', async () => {
    const root = mkdtempSync(join(tmpRoot(), 'dev-build-'))
    mkdirSync(join(root, 'src/app'), { recursive: true })

    const run = await resolved(root, { mode: 'development' })

    expect(run).toThrow(/from the environment or --mode/)
    expect(run).toThrow(/"development"/)

    rmSync(root, { recursive: true, force: true })
  })

  test('a production build passes, and so does the dev server whatever NODE_ENV says', async () => {
    const root = mkdtempSync(join(tmpRoot(), 'dev-build-'))
    mkdirSync(join(root, 'src/app'), { recursive: true })
    writeFileSync(join(root, '.env'), 'NODE_ENV=development\n')

    expect(await resolved(root, { isProduction: true })).not.toThrow()
    expect(await resolved(root, { command: 'serve' })).not.toThrow()

    rmSync(root, { recursive: true, force: true })
  })
})

// A native dependency rolled into the server bundle is a build that succeeds
// and a server that cannot load its own binary. Left external, Nitro traces
// it into .output/server/node_modules with the binary, which is what a
// package like sharp expects. Next keeps the same default list.
describe('server externals', () => {
  const app = (over: Record<string, unknown> = {}) => {
    const root = mkdtempSync(join(tmpRoot(), 'externals-'))
    mkdirSync(join(root, 'src/app'), { recursive: true })
    writeFileSync(join(root, 'src/app/page.tsx'), 'export default () => null')

    return configFor({ projectRoot: root, ...over })
  }

  const isExternal = (external: (string | RegExp)[], id: string) =>
    external.some((e) => (typeof e === 'string' ? e === id : e.test(id)))

  test('the usual native packages are external in both server bundles, subpaths included', async () => {
    const config = await app()

    for (const env of ['rsc', 'ssr']) {
      const external = config.environments[env].build.rollupOptions.external

      expect(isExternal(external, 'sharp')).toBe(true)
      expect(isExternal(external, 'sharp/lib/index.js')).toBe(true)
      expect(isExternal(external, 'better-sqlite3')).toBe(true)
      expect(isExternal(external, 'bun')).toBe(true)
      expect(isExternal(external, 'bun:sqlite')).toBe(true)
      // Where a Worker reads its bindings.
      expect(isExternal(external, 'cloudflare:workers')).toBe(true)
      // A name that merely starts the same is not the package.
      expect(isExternal(external, 'sharpen')).toBe(false)
      expect(isExternal(external, 'react')).toBe(false)
    }
  })

  test('serverExternalPackages adds to the list', async () => {
    const config = await app({ serverExternalPackages: ['@acme/native', 'lightningcss'] })
    const external = config.environments.rsc.build.rollupOptions.external

    expect(isExternal(external, '@acme/native')).toBe(true)
    expect(isExternal(external, '@acme/native/dist/x.js')).toBe(true)
    expect(isExternal(external, 'lightningcss')).toBe(true)
    expect(isExternal(external, 'sharp')).toBe(true)
  })
})
