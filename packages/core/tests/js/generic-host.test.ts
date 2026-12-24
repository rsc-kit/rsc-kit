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
  const REMOVED = [
    'interceptManifestFile',
    'routeConfig',
    'packageAlias',
    'devOrigin',
    'staticPayloads',
    'backendPaths',
    'hostManifest',
    'hostGlobal',
  ]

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
      headers: { 'X-Content-Type-Options': 'nosniff' },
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

describe('what the build writes for the app', () => {
  function appWith(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpRoot(), 'host-'))

    for (const [path, contents] of Object.entries(files)) {
      mkdirSync(join(root, path, '..'), { recursive: true })
      writeFileSync(join(root, path), contents)
    }

    return root
  }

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

  test('a route group is not part of the url, so it is not part of the type', async () => {
    // app/(marketing)/promo answers /promo. Listing the group would make the
    // one href that works fail to compile.
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'src/app/(marketing)/promo/page.tsx':
        'export const searchParams = null\nexport default function P() { return null }',
    })

    await configFor({ projectRoot: root })

    const types = readFileSync(join(root, '.rsc-kit', 'rsc-routes.d.ts'), 'utf-8')

    expect(types).toContain('| "/promo"')
    expect(types).not.toContain('| "/(marketing)')
    // The group is in the file's path, and the search map imports the page by
    // its path - that is the one place it belongs.
    expect(types).toContain('import type { searchParams as search0 } from "../src/app/(marketing)/promo/page"')
    expect(types).toContain('"/promo": typeof search0')

    rmSync(root, { recursive: true, force: true })
  })

  test('the search map imports only a page that exports searchParams', async () => {
    // A page imported for its schema is in the type of every redirect() and
    // Link to its url. press's `export default panel.Edit` has none, and
    // importing it anyway made a cycle of a resource whose create redirects
    // to its own edit page: TS7022 on the panel.
    const root = appWith({
      'src/app/page.tsx': 'export default function P() { return null }',
      'src/app/search/page.tsx': 'export const searchParams = null\nexport default function P() { return null }',
      'src/app/listed/page.tsx': "export { searchParams, default } from '../search/page'",
      'src/app/renamed/page.tsx': "export { listSearch as searchParams, default } from '../search/page'",
      'src/app/other/page.tsx': "export { searchParams as schema, default } from '../search/page'",
      'src/app/passed/page.tsx': "export * from '../search/page'",
      'src/app/admin/[id]/page.tsx': "import { panel } from '../../panel'\nexport default panel.Edit",
    })

    await configFor({ projectRoot: root })

    const types = readFileSync(join(root, '.rsc-kit', 'rsc-routes.d.ts'), 'utf-8')

    expect(types).toContain('| "/admin/[id]"')
    // By name, so the page's default export is not resolved with it: press's
    // `export default panel.Index` beside a create that only redirects was TS2303.
    expect(types).toMatch(
      /import type \{ searchParams as (search\d) \} from "\.\.\/src\/app\/search\/page"[\s\S]*"\/search": typeof \1\n/,
    )
    expect(types).toMatch(
      /import type \{ searchParams as (search\d) \} from "\.\.\/src\/app\/listed\/page"[\s\S]*"\/listed": typeof \1\n/,
    )
    expect(types).toMatch(
      /import type \{ searchParams as (search\d) \} from "\.\.\/src\/app\/renamed\/page"[\s\S]*"\/renamed": typeof \1\n/,
    )
    expect(types).not.toContain('app/other/page')
    expect(types).toContain('"/passed": SearchExportOf<typeof import("../src/app/passed/page")>')
    expect(types).not.toContain('admin/[id]/page')
    expect(types).not.toContain('import("../src/app/page")')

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

  test('the only switch is internal', async () => {
    // There is no public option: a page that must not be stored says
    // `await connection()`. Watch mode has nothing to store, so the
    // environment carries the switch for it.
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
  test('declare what the engine owns', () => {
    // The metadata types are imported rather than ambient: this package owns
    // them in metadata.ts. The build writes only what it must: the route
    // union and the engine module. A type that can be imported is imported.
    const metadata = readFileSync(join(packageRoot, 'src/metadata.ts'), 'utf-8')

    expect(metadata).toContain('export interface Metadata')
    expect(metadata).toContain('export type GenerateMetadata')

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
  function entriesOfTheHost(): Record<string, string> {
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
    const entries = entriesOfTheHost()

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

  test('answers 404 itself', () => {
    // A url nothing owns is this server's 404.
    const entries = entriesOfTheHost()

    // Through notFound(), which renders the app's not-found.tsx when there is
    // one and answers the plain string when there is not.
    expect(entries['entry.rsc.tsx']).toContain('?? (await notFound(request))')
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
