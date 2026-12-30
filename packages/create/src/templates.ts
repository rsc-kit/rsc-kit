// The files a new app gets.
//
// Kept as strings rather than a copied directory on purpose: the choices cross
// each other — the compiler changes vite.config, Tailwind changes it and the
// layout — and a template directory would need one copy per combination.

import { apiPlaces, apiTests } from './api.js'
import type { Host, Options } from './options.js'
import { ADMIN_EMAIL, pressDependencies, pressScripts, pressTest } from './press.js'
import { databaseDependencies, databaseScripts, hasDatabase, variableLines, variables } from './database.js'

const PORT = 3000

export interface Paths {
  /** Where the app/ route tree lives. */
  sourceDir: string
}

/**
 * Where this host's build writes.
 *
 * Nitro publishes the browser assets to .output/public and serves them from
 * its own root, so there is no directory or prefix for them here.
 */
export function paths(o: Options): Paths {
  return { sourceDir: o.sourceDir }
}

/** The config the RSC build runs: the app's own, on every host. */
export const configFile = (_o: Options): string => 'vite.config.ts'

/**
 * The commands, under the names someone would guess.
 *
 * `dev` and `build`, even where both are already taken. What to do
 * about that is init's decision and not this one — see mergeScripts, which
 * combines with the stock scripts and only steps aside for a script somebody
 * wrote themselves.
 */
/**
 * Another of the lockstep packages, at the same version as the engine: the
 * same range, or - for a local checkout - its folder beside packages/core.
 */
export function sibling(core: string, dir: 'cli' | 'mcp' | 'press'): string {
  return core.startsWith('file:') ? core.replace(/packages[\\/]core\/?$/, `packages/${dir}`) : core
}

export function scripts(o: Options, linted = `${o.sourceDir} tests`): Record<string, string> {
  // On Bun, Vite itself runs on Bun. `vite` is a bin with a node shebang, so
  // `bun run dev` alone still started it under Node - and a project that
  // imports `bun` or `bun:sqlite` failed at the first render with "Cannot
  // find package 'bun'", in a scaffold that had just said it was a Bun app.
  // `bun --bun` runs the bin on Bun's runtime; the dev server, the build and
  // the prerender then see the same runtime the server will.
  const vite = o.host === 'bun' ? 'bun --bun vite' : 'vite'

  return {
    dev: vite,
    build: `${vite} build`,
    // The two that produce something you ship build first, rather than reading
    // whatever .output happens to hold. Run on a project that has never been
    // built, they failed with `ENOENT opening root directory ".output/server"`
    // — a path the app did not write and has no reason to recognise. Run on one
    // built a while ago, which is worse, they silently packaged the old code.
    //
    // start and preview are left alone: they are the inner loop, they follow a
    // build in every set of instructions, and re-running one on each restart
    // costs more than it saves.
    ...(o.host === 'worker'
      ? {
          // No entry argument: the build leaves .wrangler/deploy/config.json
          // pointing at its own wrangler.json, and wrangler refuses an entry
          // beside that - "found both a user configuration file and a deploy
          // configuration file" - so the script never started.
          preview: 'wrangler dev',
          deploy: 'vite build && nitro deploy --prebuilt',
        }
      : {
          start: `${o.host === 'node' ? `node${envFile(o)}` : 'bun'} .output/server/index.mjs`,
          // Bun only, and only because serveStatic: 'inline' is set in the vite
          // config. Without that the binary compiles, serves pages, and 404s
          // every asset — the static path resolves into Bun's virtual
          // filesystem, where the files on disk are not.
          //
          // compile.mjs rather than index.mjs: the build writes it beside the
          // server, and it is what puts the frozen pages inside the binary -
          // imported by name, which a compile embeds, where the server's own
          // computed import is invisible to it.
          //
          // --splitting makes compile.mjs its own chunk. Bun parses every module
          // in a binary before it runs the first line of any, and a stop that
          // arrives in that time is the default action: a worker told to stop
          // while a large app is being parsed exits 143. The chunk that holds
          // the signal runs first. A no-op until src/commands has a file.
          //
          // Into dist/, which is already ignored. Named after the project it
          // landed a 63MB binary in the root of, next to the source, with
          // nothing in .gitignore covering it.
          //
          // compile:binary compiles the output already there, and is what the
          // build marker names: a deploy has just run build, and compile would
          // run it again. compile is the one command for a person.
          ...(o.host === 'bun'
            ? {
                compile: `${vite} build && bun run compile:binary`,
                'compile:binary': 'bun build --compile --splitting .output/server/compile.mjs --outfile dist/app',
                // The same binary as machine code: Bun 1.5's --aot, experimental.
                // Opt in by running it, or by naming it in a deploy. --aot stops
                // a binary reading .env from where it runs, which a plain one
                // does; the flag keeps the two alike.
                'compile:aot':
                  'bun build --compile --aot --compile-autoload-dotenv --splitting .output/server/compile.mjs --outfile dist/app',
              }
            : {}),
        }),
    // The route types first: they are written when Vite starts, and a
    // typecheck run without one read the last start's - a route added since
    // was not a Route yet.
    typecheck: 'rsc-kit-typegen && tsc --noEmit',
    ...databaseScripts(o),
    ...(o.press ? pressScripts(o) : {}),
    ...lintScripts(o, linted),
    ...testScripts(o, linted),
  }
}

/**
 * Bun reads .env by itself and Node only when told to. An app with a database
 * is written with a .env, and `npm start` without it answers "DATABASE_URL is
 * missing" beside a file that has it.
 */
const envFile = (o: Options): string => (hasDatabase(o) ? ' --env-file-if-exists=.env' : '')

/** Over the source and the tests: an editor applies the same rules to both. */
function lintScripts(o: Options, linted: string): Record<string, string> {
  return o.lint
    ? {
        lint: `oxlint ${linted} --type-aware --fix`,
        'lint:check': `oxlint ${linted} --type-aware --deny-warnings`,
      }
    : {}
}

function testScripts(o: Options, linted: string): Record<string, string> {
  const test =
    o.host === 'node'
      ? `node${envFile(o)}${o.press ? ' --import tsx' : ''} --test "tests/**/*.test.ts"`
      : 'bun test tests'

  return {
    test,
    // The one command an agent runs before saying it is done. Each part exists
    // on its own; this is so nothing has to remember the list.
    check: [
      'rsc-kit-typegen',
      'tsc --noEmit',
      ...(o.lint ? [`oxlint ${linted} --type-aware --deny-warnings`] : []),
      test,
    ].join(' && '),
  }
}

export function packageJson(o: Options): string {
  const deps: Record<string, string> = {
    '@rsc-kit/core': o.core,
    react: '^19.3.1',
    'react-dom': '^19.3.1',
  }

  const dev: Record<string, string> = {
    '@types/react': '^19.2.18',
    '@types/react-dom': '^19.2.7',
    typescript: '^7.0.2',
    vite: '^8.1.5',
    // Pinned: Nitro numbers its releases by date, so to npm each one is a
    // patch of 3.0 and a range would take in whatever the next one changes.
    nitro: '3.0.26122300',
    ...(o.host === 'worker' ? { wrangler: '^4.0.0', '@cloudflare/workers-types': '^5.0.0' } : {}),
    // Not redundant, though it is also the engine's peer: the generated entry
    // imports '@vitejs/plugin-rsc/rsc' by specifier, so it has to resolve from
    // the app. bun hoists peers and makes that work by accident; npm does not,
    // and the build fails on a specifier nothing in the app depends on.
    '@vitejs/plugin-rsc': '^0.5.34',
  }

  // The CLI and the MCP server, at the engine's own version. Not installed,
  // bunx and npx fetched the newest of each: rsc-kit agents wrote a newer
  // version's rules into AGENTS.md, the MCP server answered how_to and rules
  // for features this app does not have, and rsc-kit info described a build
  // the installed engine would not make. Installed, the local copy runs, and
  // upgrading rsc-kit upgrades all three together.
  dev['rsc-kit'] = sibling(o.core, 'cli')
  dev['@rsc-kit/mcp'] = sibling(o.core, 'mcp')

  if (runsOnNode(o)) dev['@types/node'] = '^24.0.0'
  else dev['@types/bun'] = '^1.4.0'

  // Always, not only for the compiler: this is also what gives a client
  // component Fast Refresh, so without it every edit to one is a full reload
  // and any state it held is gone.
  dev['@vitejs/plugin-react'] = '^6.0.0'

  if (o.compiler === 'oxc') dev['oxc-transform-react'] = 'latest'

  if (o.compiler === 'babel') {
    dev['@rolldown/plugin-babel'] = 'latest'
    dev['babel-plugin-react-compiler'] = 'latest'
  }

  if (o.tailwind) {
    dev['tailwindcss'] = '^4.0.0'
    dev['@tailwindcss/vite'] = '^4.0.0'
  }

  // Type-aware, for the rules below that read what an expression's type is.
  if (o.lint) {
    dev['oxlint'] = '^1.81.0'
    dev['oxlint-tsgolint'] = '^7.0.2003'
  }

  if (o.validation === 'zod') deps['zod'] = '^4.0.0'
  if (o.validation === 'valibot') deps['valibot'] = '^1.0.0'
  if (o.validation === 'arktype') deps['arktype'] = '^2.1.0'
  if (o.env) deps['@t3-oss/env-core'] = '^0.13.0'
  if (o.mcp) deps['@modelcontextprotocol/server'] = '^2.6.0'

  const data = databaseDependencies(o)

  Object.assign(deps, data.deps)
  Object.assign(dev, data.dev)

  if (o.press) {
    const press = pressDependencies(o, sibling(o.core, 'press'))

    Object.assign(deps, press.deps)
    Object.assign(dev, press.dev)
  } else if (!o.api) {
    // The welcome page's display face, imported by its welcome.css. Delete the
    // page and this goes with it.
    deps['@fontsource/instrument-serif'] = '^5.3.0'
  }

  return (
    JSON.stringify(
      {
        name: o.name,
        type: 'module',
        private: true,
        scripts: scripts(o),
        dependencies: sorted(deps),
        devDependencies: sorted(dev),
      },
      null,
      2,
    ) + '\n'
  )
}

const sorted = (o: Record<string, string>) =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))

/** One server per app, so it needs no qualifier. */
/**
 * The Nitro preset for a host.
 *
 * This is the whole of what a host is now. Nitro carries presets for Vercel,
 * Netlify, Azure, Deno and the rest, and none of them need anything here — a
 * preset is a string in a config file, not a server we write and keep working.
 */
/**
 * Whether the server this app builds runs on Node. Everything that names a
 * runtime - the types, the MCP launcher - asks this.
 */
export const runsOnNode = (o: Pick<Options, 'host'>): boolean => o.host === 'node'

export const preset = (host: Host): string =>
  host === 'worker' ? 'cloudflare_module' : host === 'node' ? 'node' : 'bun'

export function viteConfig(o: Options): string {
  const imports = ["import { defineConfig } from 'vite'"]
  const plugins: string[] = []

  imports.push(
    o.compiler === 'babel'
      ? "import react, { reactCompilerPreset } from '@vitejs/plugin-react'"
      : "import react from '@vitejs/plugin-react'",
  )

  if (o.compiler === 'babel') imports.push("import babel from '@rolldown/plugin-babel'")

  if (o.tailwind) imports.push("import tailwindcss from '@tailwindcss/vite'")

  imports.push("import { rscKit } from '@rsc-kit/core/vite'")
  imports.push("import { nitro } from 'nitro/vite'")

  const p = paths(o)

  // Where the build writes. Assets are not here: Nitro publishes those to
  // .output/public and serves them itself.
  const options = [
    `sourceDir: '${p.sourceDir}'`,
    // A service worker: the app survives a reload with no network. Off
    // unless asked for, because it outlives the code that installed it.
    ...(o.pwa ? ['offline: true'] : []),
    // The document at /openapi.json, derived from the routes and their schemas.
    ...(o.api ? ['openapi: true'] : []),
    // The policy, composed per page: a hash for each inline script a stored
    // page carries, a nonce where a response streams. Extend it for a
    // third-party script: contentSecurityPolicy: { extend: { 'script-src': '...' } }.
    ...(o.csp
      ? [
          // The panel previews a chosen image before it is uploaded.
          o.press ? "contentSecurityPolicy: { extend: { 'img-src': 'blob:' } }" : 'contentSecurityPolicy: {}',
        ]
      : []),
  ]

  // Nitro leads: it builds the server around the rsc entry's default export,
  // and rscKit tells plugin-rsc not to install a handler competing for that
  // role. serveStatic: 'inline' embeds the built assets, without which a
  // compiled binary serves pages and 404s every asset.
  //
  // Not optional, and not a flag on rscKit() either — the plugin builds for
  // Nitro and nothing else, so a config without this line has no server.
  // On Workers, the runtime's compatibility date is pinned to the day the app
  // was made: left to Nitro it is each build's own date, so behaviour changed
  // from one build to the next, and a wrangler older than the build refused to
  // run it at all.
  plugins.push(
    o.host === 'worker'
      ? `nitro({ preset: 'cloudflare_module', serveStatic: 'inline', compatibilityDate: '${new Date().toISOString().slice(0, 10)}' })`
      : `nitro({ preset: ${JSON.stringify(preset(o.host))}, serveStatic: 'inline' })`,
  )
  plugins.push(`rscKit({
      ${options.join(',\n      ')},
    })`)

  plugins.push(o.compiler === 'oxc' ? 'react({ compiler: true })' : 'react()')

  if (o.compiler === 'babel') plugins.push('babel({ presets: [reactCompilerPreset()] })')
  if (o.tailwind) plugins.push('tailwindcss()')

  // `@/` for the source directory. Vite does not read tsconfig `paths`, so the
  // alias has to exist here as well or the import type-checks and then fails to
  // resolve — and the tsconfig half is what tools like shadcn look for when
  // they ask whether this project has an import alias at all.
  return `${imports.join('\n')}
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [
    ${plugins.join(',\n    ')},
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./${o.sourceDir}', import.meta.url)),
    },
  },
})
`
}

export const tsconfig = (o: Options): string =>
  JSON.stringify(
    {
      compilerOptions: {
        target: 'ESNext',
        module: 'ESNext',
        moduleResolution: 'bundler',

        // `@/thing` for `<sourceDir>/thing`. Matched by resolve.alias in the
        // vite config, which is what actually resolves it — this half is for
        // the type system, and for the tools that read a tsconfig to find out
        // whether the project has an import alias. shadcn refuses to init
        // without one.
        //
        // No `baseUrl`: TypeScript removed it, and emitting it now is an
        // outright TS5102 on a freshly scaffolded app. Paths resolve relative
        // to this file without it.
        paths: { '@/*': [`./${o.sourceDir}/*`] },
        jsx: 'react-jsx',
        strict: true,
        noEmit: true,

        // Vite hands each file to esbuild alone, with no view of any other, so
        // the type system should only allow what a single-file transpiler can
        // actually carry out — re-exporting a type without `export type`, a
        // const enum, a file that is a script rather than a module.
        isolatedModules: true,
        moduleDetection: 'force',

        // An import means what it says. Without this, `import { Thing }` where
        // Thing is only a type is erased silently — and in an RSC app the
        // difference between an erased import and a real one is the difference
        // between a type reference and dragging a server module into the client
        // bundle. Requiring `import type` makes the graph split something you
        // can see in the source rather than infer from the output.
        verbatimModuleSyntax: true,
        skipLibCheck: true,
        resolveJsonModule: true,

        // `list[0]` and `record[key]` may be undefined, and the type says so.
        // Without it an empty array or a missing key reads as a value, and
        // the first anyone hears of it is a crash in production.
        noUncheckedIndexedAccess: true,

        types:
          o.host === 'worker'
            ? // A Worker has neither node globals nor Bun's: its own types, and
              // vite/client for import.meta.env. Bun's as well, because the
              // tests run under bun:test - the two sets coexist.
              ['@cloudflare/workers-types', 'vite/client', '@types/bun']
            : runsOnNode(o)
              ? ['node', 'vite/client']
              : ['@types/bun', 'vite/client'],
      },
      // .rsc-kit holds the generated ambient declarations. Ambient means
      // inside the project, and `include` is what decides that — leave it out
      // and typed routes silently fall back to string.
      include: [`${o.sourceDir}/**/*`, 'tests/**/*', '.rsc-kit/**/*'],
    },
    null,
    2,
  ) + '\n'

export function layout(o: Options): string {
  return `${o.tailwind ? "import './styles.css'\n" : ''}import type { ReactNode } from 'react'
import type { Metadata } from '@rsc-kit/core/metadata'

export const metadata: Metadata = {
  title: { template: '%s · ${o.name}', default: '${o.name}' },
}

// The root layout owns <html>. Everything below it is a segment the router can
// replace on its own without re-rendering this. The charset and viewport meta
// are written into every document by the build; export const viewport changes it.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
`
}

/**
 * A test that goes through the real build, so there is one to extend.
 *
 * Without it, "add a test" starts with choosing a runner and a way to reach
 * the app, and what gets chosen is a port, a spawned server, and a sleep. This
 * is the shape instead: the deployed handler, a Request in, a Response out.
 */
/** Bun's test settings: the preload below, before every test file. */
export const bunfig = `[test]
preload = ["./tests/preload.ts"]
`

/**
 * What every test file sees first.
 *
 * `import 'server-only'` is honoured by the build - a client file importing
 * the module fails to build rather than shipping a secret - and resolves to
 * nothing on the server. Under bun test it is the real package, which throws
 * on import, so an action or a route that carries the line would not be a
 * function a test can call. Stubbed here, once.
 */
export const testPreload = `import { mock } from 'bun:test'

// The build honours this import and resolves it to nothing on the server;
// the real package throws when imported, which is what a test would hit.
void mock.module('server-only', () => ({}))
void mock.module('client-only', () => ({}))
`

export function smokeTest(o: Options): string {
  const runner =
    o.host === 'node'
      ? `import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'`
      : `import { beforeAll, describe, expect, test } from 'bun:test'`
  const setup = o.host === 'node' ? 'before' : 'beforeAll'
  const ok =
    o.host === 'node'
      ? `    assert.equal(res.status, 200)
    assert.match(await res.text(), /${o.name}/)`
      : `    expect(res.status).toBe(200)
    expect(await res.text()).toContain('${o.name}')`
  const what = o.api ? 'route' : 'page'
  const home = `  test('serves the home page', async () => {
    const res = await app.fetch('/')

${ok}
  })
`
  const missing =
    o.host === 'node'
      ? `    assert.equal((await app.fetch('/no-such-${what}')).status, 404)`
      : `    expect((await app.fetch('/no-such-${what}')).status).toBe(404)`

  const press = o.press ? pressTest(o) : { imports: '', setup: '', tests: '' }

  return `// The whole app as it is deployed, without a port or a browser.
//
// createTestApp builds when the source is newer than the last build and hands
// back the same Request → Response handler the server runs: the real router,
// the real middleware, the real api routes, the pages the build stored.
${runner}
${press.imports}import { createTestApp } from '@rsc-kit/core/testing'
${press.setup}
let app: Awaited<ReturnType<typeof createTestApp>>

${setup}(async () => {
  app = await createTestApp()
}${o.host === 'node' ? '' : ', 120_000'})

describe('the app', () => {
${o.api ? apiTests(o) : home}

  test('answers a url that matches nothing with a 404', async () => {
${missing}
  })
})
${press.tests}`
}

export function page(o: Options): string {
  // Deliberately nothing that changes between renders.
  //
  // This page said "Rendered on the server at {new Date()}" — and every route
  // it can is frozen at build time, so that timestamp was the build's and
  // never moved again. Reload and the same instant is still there, under a
  // sentence claiming it was rendered just now. The first thing the starter
  // did was look broken, and the fix someone reaches for is to stop
  // prerendering the page that is teaching them about prerendering.
  //
  // Styled by its own welcome.css rather than Tailwind: the page is the same
  // with or without it, and deleting the two files leaves nothing behind.
  return `import './welcome.css'
import type { Metadata } from '@rsc-kit/core/metadata'
import { Counter } from '../components/Counter'

export const metadata: Metadata = { title: 'Home' }

// What happens to this page, in the order it happens. A picture of the
// order, not a measurement.
const trace = [
  ['build', 'page.tsx rendered to HTML', 'stored'],
  ['GET /', 'the stored file, as it is', 'sent'],
  ['js', 'React, the router and Counter.tsx', 'loaded'],
  ['click', 'count + 1, in the browser', 'live'],
] as const

const rise = (ms: number) => ({ animationDelay: ms + 'ms' })

// A server component. It runs on the server and ships no JavaScript of its
// own — this file is not in the browser bundle. It can be \`async\` and await
// whatever it needs; nothing here does yet.
export default function HomePage() {
  return (
    <div className="welcome">
      <div aria-hidden className="welcome-grain" />
      <Mark aria-hidden className="welcome-turn" />

      <div className="welcome-frame">
        <header className="welcome-rise welcome-header" style={rise(0)}>
          <a href="/" className="welcome-brand">
            <Mark />
            ${o.name}
          </a>
          <nav className="welcome-nav">
            <a href="https://docs.rsc-kit.dev" target="_blank">Docs</a>
            <a href="https://github.com/rsc-kit/rsc-kit" target="_blank">GitHub</a>
          </nav>
        </header>

        <main className="welcome-main">
          <section>
            <p className="welcome-rise welcome-eyebrow" style={rise(80)}>
              rsc-kit · React Server Components
            </p>

            <h1 className="welcome-rise" style={rise(160)}>
              Rendered on the server. <mark>Hydrated</mark> where it asks.
            </h1>

            <p className="welcome-rise welcome-lede" style={rise(260)}>
              This page is a React Server Component. It rendered once, at build, and
              reached the browser as HTML. The only code that came with it is the
              counter&apos;s, because its file starts with <code>&apos;use client&apos;</code>.
            </p>

            <div className="welcome-rise welcome-actions" style={rise(340)}>
              <Counter />
              <a href="https://docs.rsc-kit.dev/tutorial/1-pages-and-links/" target="_blank" className="welcome-primary">
                Start the tutorial <span aria-hidden>→</span>
              </a>
            </div>
          </section>

          <section className="welcome-rise" style={rise(420)} aria-label="How this page arrives">
            <figure className="welcome-trace">
              <div className="welcome-trace-head">
                <span>
                  <b>GET</b> /
                </span>
                <span>
                  <i className="welcome-pulse" /> prerendered
                </span>
              </div>
              <ol>
                {trace.map(([step, what, state]) => (
                  <li key={step}>
                    <span className={step === 'js' ? 'welcome-hot' : undefined}>{step}</span>
                    <span>{what}</span>
                    <span>{state}</span>
                  </li>
                ))}
              </ol>
              <figcaption>
                In production this page is a file the build wrote. Nothing renders when it
                is asked for, and the counter is the only part that runs in the browser.
              </figcaption>
            </figure>
          </section>
        </main>

        <footer className="welcome-rise welcome-files" style={rise(560)}>
          <div>
            <p>01</p>
            <code>${o.sourceDir}/app/page.tsx</code>
            <p>This page. Edit it and the change arrives without a reload.</p>
          </div>
          <div>
            <p>02</p>
            <code>${o.sourceDir}/components/Counter.tsx</code>
            <p>&apos;use client&apos;: the one file here whose code reaches the browser.</p>
          </div>
          <div>
            <p>03</p>
            <code>${o.sourceDir}/app/about/page.tsx</code>
            <p>Create it and /about exists. There is no route table to update.</p>
          </div>
        </footer>
      </div>
    </div>
  )
}

// The rsc-kit mark.
function Mark(props: { className?: string; 'aria-hidden'?: boolean }) {
  return (
    <svg {...props} viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M81 36 64 0 47 36l-1 2-9-10a6 6 0 0 0-9 9l10 10h-2L0 64l36 17h2L28 91a6 6 0 1 0 9 9l9-10 1 2 17 36 17-36v-2l9 10a6 6 0 1 0 9-9l-9-9 2-1 36-17-36-17-2-1 9-9a6 6 0 1 0-9-9l-9 10v-2Zm-17 2-2 5c-4 8-11 15-19 19l-5 2 5 2c8 4 15 11 19 19l2 5 2-5c4-8 11-15 19-19l5-2-5-2c-8-4-15-11-19-19l-2-5Z"
      />
      <path d="M118 19a6 6 0 0 0-9-9l-3 3a6 6 0 1 0 9 9l3-3Zm-96 4c-2 2-6 2-9 0l-3-3a6 6 0 1 1 9-9l3 3c3 2 3 6 0 9Zm0 82c-2-2-6-2-9 0l-3 3a6 6 0 1 0 9 9l3-3c3-2 3-6 0-9Zm96 4a6 6 0 0 1-9 9l-3-3a6 6 0 1 1 9-9l3 3Z" />
    </svg>
  )
}
`
}

/**
 * The welcome page's stylesheet: plain CSS, so the page looks the same with
 * Tailwind or without it. Everything is under .welcome, and the rules
 * outside it apply only while the page is on screen.
 */
export const welcomeStyles = `/* The welcome page's own styles. Delete this file with the page, and
   @fontsource/instrument-serif from package.json with it. */
@import '@fontsource/instrument-serif/400.css';
@import '@fontsource/instrument-serif/400-italic.css';

/* The palette is on <html>, not .welcome, so the page's own colour is what
   shows when it is pulled past its top or bottom, rather than a white page
   behind a dark one. */
html:has(.welcome) {
  --paper: oklch(0.985 0.004 95);
  --ink: oklch(0.17 0.005 95);
  --quiet: oklch(0.5 0.01 95);
  --rule: oklch(0.17 0.005 95 / 0.12);
  --mark: oklch(0.9 0.17 105);

  color-scheme: light dark;
  background: var(--paper);
}

@media (prefers-color-scheme: dark) {
  html:has(.welcome) {
    --paper: oklch(0.13 0.003 95);
    --ink: oklch(0.95 0.006 95);
    --quiet: oklch(0.66 0.01 95);
    --rule: oklch(0.95 0.006 95 / 0.12);
    --mark: oklch(0.88 0.18 105);
  }
}

body:has(.welcome) {
  margin: 0;
  background: var(--paper);
}

.welcome {
  --serif: 'Instrument Serif', ui-serif, Georgia, serif;
  --mono: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  --sans: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;

  position: relative;
  isolation: isolate;
  min-height: 100vh;
  overflow: hidden;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--sans);
  -webkit-font-smoothing: antialiased;
}

.welcome *,
.welcome *::before {
  box-sizing: border-box;
}

.welcome ::selection {
  background: var(--mark);
  color: #000;
}

.welcome a {
  color: inherit;
  text-decoration: none;
}

.welcome code {
  font-family: var(--mono);
  font-size: 0.92em;
}

.welcome-grain {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  opacity: 0.07;
  mix-blend-mode: multiply;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.5'/%3E%3C/svg%3E");
}

@media (prefers-color-scheme: dark) {
  .welcome-grain {
    opacity: 0.05;
    mix-blend-mode: screen;
  }
}

.welcome-turn {
  position: absolute;
  right: -18vw;
  bottom: -22vw;
  z-index: -1;
  width: min(64vw, 920px);
  height: min(64vw, 920px);
  fill: currentColor;
  opacity: 0.045;
  pointer-events: none;
  animation: welcome-turn 140s linear infinite;
}

.welcome-frame {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  max-width: 72rem;
  margin: 0 auto;
  padding: 0 1.5rem;
}

.welcome-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 1.25rem 0;
  border-bottom: 1px solid var(--rule);
}

.welcome-brand {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  font-family: var(--mono);
  font-size: 13px;
  font-weight: 500;
}

.welcome-brand svg {
  width: 24px;
  height: 24px;
  fill: currentColor;
}

.welcome-nav {
  display: flex;
  gap: 1.25rem;
  font-size: 13px;
  color: var(--quiet);
}

.welcome-nav a:hover {
  color: var(--ink);
}

.welcome-main {
  display: grid;
  flex: 1;
  align-items: center;
  gap: 3.5rem;
  padding: 3.5rem 0;
}

.welcome-eyebrow {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin: 0 0 1.75rem;
  font-family: var(--mono);
  font-size: 11px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--quiet);
}

.welcome-eyebrow::before {
  content: '';
  width: 2rem;
  height: 1px;
  background: currentColor;
}

.welcome h1 {
  margin: 0;
  font-family: var(--serif);
  font-size: clamp(3.1rem, 7.4vw, 6.4rem);
  font-weight: 400;
  line-height: 0.92;
  letter-spacing: -0.02em;
}

.welcome mark {
  position: relative;
  z-index: 0;
  display: inline-block;
  padding-right: 0.06em;
  background: none;
  color: #000;
  font-style: italic;
}

.welcome mark::before {
  content: '';
  position: absolute;
  inset: 0.2em -0.1em 0.02em;
  z-index: -1;
  background: var(--mark);
  transform: skewX(-6deg);
}

.welcome-lede {
  max-width: 34rem;
  margin: 2rem 0 0;
  font-size: 15px;
  line-height: 1.65;
  color: var(--quiet);
}

.welcome-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  margin-top: 2.5rem;
}

.welcome-primary,
.welcome .counter {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.625rem 1.25rem;
  border-radius: 999px;
  font: 500 14px/1.4 var(--sans);
  transition:
    transform 0.2s,
    border-color 0.2s;
}

.welcome .welcome-primary {
  background: var(--ink);
  color: var(--paper);
}

.welcome-primary:hover {
  transform: translateY(-2px);
}

.welcome .counter {
  border: 1px solid var(--rule);
  background: transparent;
  color: inherit;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.welcome .counter:hover {
  border-color: var(--ink);
}

.welcome-trace {
  margin: 0;
  overflow: hidden;
  border-radius: 1rem;
  background: oklch(0.16 0.004 95);
  color: oklch(0.93 0.006 95);
  box-shadow:
    0 0 0 1px oklch(0 0 0 / 0.05),
    0 1px 0 oklch(1 0 0 / 0.06) inset,
    0 30px 60px -20px oklch(0 0 0 / 0.45);
}

@media (prefers-color-scheme: dark) {
  .welcome-trace {
    background: oklch(0.19 0.004 95);
    box-shadow:
      0 0 0 1px oklch(1 0 0 / 0.1),
      0 30px 60px -20px oklch(0 0 0 / 0.45);
  }
}

.welcome-trace-head {
  display: flex;
  justify-content: space-between;
  padding: 0.75rem 1.25rem;
  border-bottom: 1px solid oklch(1 0 0 / 0.1);
  font-family: var(--mono);
  font-size: 11px;
  color: oklch(1 0 0 / 0.5);
}

.welcome-trace-head b {
  font-weight: 400;
  color: oklch(1 0 0 / 0.9);
}

.welcome-pulse {
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 0.375rem;
  border-radius: 50%;
  background: var(--mark);
  vertical-align: 1px;
  animation: welcome-pulse 1.6s ease-in-out infinite;
}

.welcome-trace ol {
  margin: 0;
  padding: 0.75rem 0.5rem;
  list-style: none;
  font-family: var(--mono);
  font-size: 12.5px;
}

.welcome-trace li {
  display: grid;
  grid-template-columns: 3.75rem minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 0.75rem;
  padding: 0.5rem 0.75rem;
  border-radius: 0.375rem;
  animation: welcome-line 0.5s ease-out both;
}

.welcome-trace li:hover {
  background: oklch(1 0 0 / 0.04);
}

.welcome-trace li:nth-child(1) { animation-delay: 700ms; }
.welcome-trace li:nth-child(2) { animation-delay: 960ms; }
.welcome-trace li:nth-child(3) { animation-delay: 1220ms; }
.welcome-trace li:nth-child(4) { animation-delay: 1480ms; }

.welcome-trace li > :first-child {
  color: oklch(1 0 0 / 0.45);
}

.welcome-trace li > :first-child.welcome-hot {
  color: var(--mark);
}

.welcome-trace li > :nth-child(2) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.welcome-trace li > :last-child {
  font-size: 10.5px;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: oklch(1 0 0 / 0.35);
}

.welcome-trace figcaption {
  padding: 0.75rem 1.25rem;
  border-top: 1px solid oklch(1 0 0 / 0.1);
  font-size: 12px;
  line-height: 1.6;
  color: oklch(1 0 0 / 0.5);
}

.welcome-files {
  display: grid;
  padding: 2rem 0;
  border-top: 1px solid var(--rule);
}

.welcome-files div {
  padding: 0.75rem 2rem 0.75rem 0;
}

.welcome-files p {
  margin: 0.25rem 0 0;
  font-size: 13px;
  line-height: 1.4;
  color: var(--quiet);
}

.welcome-files p:first-child {
  margin: 0 0 0.375rem;
  font-family: var(--mono);
  font-size: 11px;
}

.welcome-files code {
  font-size: 13px;
  font-weight: 500;
  overflow-wrap: anywhere;
}

@media (min-width: 640px) {
  .welcome-files {
    grid-template-columns: repeat(3, 1fr);
  }
}

@media (min-width: 1024px) {
  .welcome-frame {
    padding: 0 2.5rem;
  }

  .welcome-main {
    grid-template-columns: 7fr 5fr;
    gap: 2.5rem;
    padding: 5rem 0;
  }

  .welcome-turn {
    right: -8vw;
    bottom: -14vw;
    width: min(52vw, 920px);
    height: min(52vw, 920px);
  }
}

.welcome-rise {
  animation: welcome-rise 0.9s cubic-bezier(0.2, 0.7, 0.1, 1) both;
}

@keyframes welcome-rise {
  from {
    opacity: 0;
    transform: translateY(14px);
    filter: blur(4px);
  }
}

@keyframes welcome-line {
  from {
    opacity: 0;
    transform: translateX(-6px);
  }
}

@keyframes welcome-turn {
  to {
    transform: rotate(360deg);
  }
}

@keyframes welcome-pulse {
  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .welcome-rise,
  .welcome-trace li,
  .welcome-turn,
  .welcome-pulse {
    animation: none;
  }
}
`

export function counter(_o: Options): string {
  return `'use client'

import { useState } from 'react'

// "use client" is the boundary: this component and what it imports are the
// only things that reach the browser.
export function Counter() {
  const [count, setCount] = useState(0)

  return (
    <button type="button" className="counter" onClick={() => setCount(count + 1)}>
      Clicked {count} times
    </button>
  )
}
`
}

/**
 * Tailwind needs @source pointing at the RSC tree.
 *
 * Server components never enter the client module graph and Tailwind's
 * detection roots at the Vite root, so without this the utilities layer holds
 * only classes scraped from the generated entries. The build still succeeds
 * and nothing warns — the page just arrives unstyled.
 */
const SOURCE = `/* The whole source tree, not just this directory. A client component is found
   automatically because it enters the browser bundle; a server component never
   does, so anything it uses has to be declared here or it is silently absent
   from the stylesheet. */
@source '../';
`

export const styles = `@import 'tailwindcss';

${SOURCE}`

export function gitignore(o: { host: string; sourceDir?: string; db?: Options['db']; press?: boolean }): string {
  return (
    gitignoreLines +
    (o.db === 'sqlite' ? '\n# The database itself; its migrations are committed.\ndatabase/*.sqlite*\n' : '') +
    (o.press ? '\n# Photos uploaded in the panel.\nstorage/uploads/\n' : '')
  )
}

const gitignoreLines = `node_modules
.output
dist
*.bun-build
*.log
.DS_Store

# Rewritten by the build every run: the types, the route table and the build
# report.
.rsc-kit/

# Secrets. The example is the one to commit.
.env
.env.*
!.env.example
`

/**
 * oxlint, with the React Compiler's own rules turned on.
 *
 * Those `react/*` rules are the interesting half here: purity, immutability,
 * set-state-in-render. They describe what the compiler needs in order to
 * memoise safely, and they are worth running whether or not the compiler is
 * enabled — a component that breaks them is a component with a bug the
 * compiler would have made louder.
 *
 * `correctness: error` rather than the enumerated list an eslint migration
 * leaves behind: a new project has nothing to grandfather in.
 */
export function oxlintConfig(o: Options): string {
  return (
    JSON.stringify(
      {
        $schema: './node_modules/oxlint/configuration_schema.json',
        plugins: ['typescript', 'react', 'unicorn'],
        categories: { correctness: 'error' },
        env: { builtin: true, browser: true, node: true },
        rules: {
          'react/rules-of-hooks': 'error',
          'react/purity': 'error',
          'react/set-state-in-render': 'error',
          'react/set-state-in-effect': 'error',
          'react/immutability': 'error',
          'react/preserve-manual-memoization': 'error',
          'react/error-boundaries': 'error',
          'react/refs': 'error',
          'react/globals': 'error',
          'react/static-components': 'error',
          // Off, not error: the compiler infers dependencies, and the rule
          // reports on code it has already handled.
          'react/exhaustive-deps': o.compiler === 'none' ? 'error' : 'off',
          'typescript/no-explicit-any': 'error',
          'typescript/ban-ts-comment': 'error',
          'typescript/no-unsafe-function-type': 'error',
          // Type-aware, and here for one reason: an action resolves with an
          // ActionResult, not its value. Read as text without `.data` -
          // `/t/${result}`, `String(result)`, `result + x` - it is
          // "[object Object]", and the page navigates there.
          'typescript/restrict-template-expressions': 'error',
          'typescript/no-base-to-string': 'error',
          'typescript/restrict-plus-operands': 'error',
          // node:test's describe() and test() return promises the runner waits for
          // itself, so an editor would mark every test in the file.
          ...(o.host === 'node'
            ? {
                'typescript/no-floating-promises': [
                  'error',
                  { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['describe', 'test'] }] },
                ],
              }
            : {}),
          'no-unused-vars': 'error',
          'prefer-const': 'error',
          'no-var': 'error',
        },
        // The build rewrites these on every run, and lints nobody can act on
        // are lints people learn to ignore.
        ignorePatterns: ['.rsc-kit', 'dist', `${o.sourceDir}/rsc-*.d.ts`],
      },
      null,
      2,
    ) + '\n'
  )
}

/**
 * What an agent working in this project needs to know and would otherwise guess.
 *
 * Not a summary of the documentation. Every line here is a thing that is easy
 * to get wrong from React or Next habits and produces code that looks right:
 * the wrong directive, a client component reaching for the request, a check
 * written in the component instead of the action. An agent that knows the
 * documentation exists will still write those, because they are what the
 * neighbouring frameworks taught it.
 *
 * AGENTS.md rather than CLAUDE.md: it is the cross-tool name, and Claude Code
 * reads it too.
 */
/** The manifest an installable app declares, beside its routes. */
export function manifest(o: Options): string {
  const name = o.name
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(' ')

  return `import type { WebManifest } from '@rsc-kit/core/manifest-file'

// What makes this app installable. The icons need no listing: icon-*.png,
// icon-maskable-*.png and apple-icon.png beside this file are found by name,
// their sizes read from it. Replace them with your own; for iOS launch
// screens add apple-splash-WIDTHxHEIGHT.png - see the PWA guide.
export default {
  // The app's identity. Without it a browser derives one from startUrl, and
  // changing that later leaves everyone who installed with an orphaned app.
  id: '/',
  name: '${name}',
  shortName: '${name}',
  description: '${name}, installable and working offline.',
  // The Android splash screen is this colour behind the icon.
  backgroundColor: '#f8fafc',
  themeColor: '#0f172a',
} satisfies WebManifest
`
}

/** What a navigation with no network and nothing cached lands on. */
export const offlinePage = `// Served by the service worker when there is no network and nothing cached
// for the page asked for. It has to stay static - no cookies(), no headers() -
// because there is no request to render it for; the build says if it is not.
export default function Offline() {
  return (
    <main>
      <h1>You are offline</h1>
      <p>This page is not saved on this device. Try again once you are back online.</p>
    </main>
  )
}
`

/** `actionClient` is where this app's action client is; a scaffold writes it at the default. */
export function agents(o: Options, actionClient = `${o.sourceDir}/lib/action-client.ts`): string {
  const pm = o.host === 'node' ? 'npm run' : 'bun run'

  return `# Working in this project

React Server Components through \`@rsc-kit/core\`, a Vite plugin. Routes are
files under \`${o.sourceDir}/app\`. There is no server file to edit — the build
generates it.

Read the guides at https://docs.rsc-kit.dev before reaching for a pattern from
another framework. The notes below are only the things most often got wrong.

The \`rsc-kit\` MCP server in \`.mcp.json\` answers from this project's last
build — which routes froze and why, what is heaviest — and has the long-form
recipe for anything here (\`how_to\`). Ask it before guessing.

## Rules

Follow these on every change. Each is explained further down.

- **A change is not done without its test**, and not done until \`${pm} check\` passes.
  A route, action, query or api route that is added or changed gets one.
- **Every environment variable is declared in \`${o.sourceDir}/env.ts\`** - server or
  \`VITE_\` client schema - and in \`.env.example\`, rsc-kit's own included
  (\`RSC_SIGNING_SECRET\`, once a page uses \`refreshOn\`). Server code reads
  \`env\` from it, never \`process.env\`; a client component reads its \`VITE_\` value
  from \`import.meta.env\`, already checked there.${o.env ? '' : ` No \`env.ts\` yet? \`how_to({ topic: 'env' })\` sets it up.`}
- **Pages paint at once.** A page is synchronous; each read is an async
  component under its own \`<Suspense>\`. Reach for \`loading.tsx\` only when a
  route's whole body is one read.
- **Server components call the data function directly** - never \`fetch\` this
  app's own api routes from the server.
- **Live data**: \`refreshOn\` on the section and \`changed()\` where the data
  changes. \`usePolling\` only for data nothing can announce. Never
  \`setInterval\` with \`refresh()\`.
- **What every tab shares** (a header, a status) lives in the layout, as a
  section in its own \`<Suspense>\` when it shows data that changes - never drawn
  again in each tab's page, where a tab switch replaces it with the page's
  fallback. Any page under the layout can refresh it by name.
- **Every action and query is built from the client in \`${actionClient}\`**,
  and authorisation is its \`.use()\` middleware - never a check written in a
  component. A bare \`'use server'\` function fails the build and answers 404:
  every export is guarded (\`.use()\`) or public (\`.public()\`), on purpose.
- **Links and redirects are typed**: \`\`<Link href={\`/posts/\${slug}\`}>\`\`, a template
  literal, so a renamed route fails the typecheck. Never build urls by
  concatenation.
- **Leaving the app is a document load**: \`redirect('https://other.site/…')\` works as
  written.
- **Metadata is \`export const metadata\`** (or \`generateMetadata\`), never tags in
  a page's markup.
- **Never edit generated files**: \`.rsc-kit/\`. Change what they are generated from.
- **Secrets are generated, never invented or committed**: \`openssl rand -base64 32\`,
  kept in \`.env\` (ignored) and the platform's secret settings.
- **Ask before guessing**: \`how_to\` has the pattern for anything here; a
  pattern from another framework is usually wrong here.

## Commands

\`\`\`sh
${pm} dev        # vite, with the engine in it
${pm} build      # builds and prerenders; prints what it froze
${pm} check      # typecheck, lint and tests — run before saying it is done
\`\`\`

Tests live in \`tests/\` and go through the real build: \`createTestApp()\` from
\`@rsc-kit/core/testing\` hands back the deployed Request → Response handler,
so a test fetches a url and reads the response. Extend \`tests/app.test.ts\`;
do not add a runner, a port or a spawned server. Actions, queries and api
routes are plain functions and can also be called directly.

**A change is not done without its test.** A guarded route gets a test that a
stranger is turned away; an action gets a test of its refusal, and one that
someone else's id is refused; an api route gets its 4xx. The exact shapes are
in \`how_to({ topic: 'testing' })\`. Then \`${pm} check\`. Nothing here needs
the app running - the build and the tests are the verification.

**Read the build output.** It is not decoration — it says which routes were
stored, which render per request, and why:

\`\`\`
  ○  /account               85 kB
  ◐  /locale                85 kB
     cookies(), headers() stream per request; the rest is stored
\`\`\`

If a page you expected to be static is not, the reason is on that line. Do not
guess at it.

## Server and client

Every component is a **server** component unless its file starts with
\`"use client"\`. Server components can be \`async\` and read the database
directly. They do not ship to the browser.

Add \`"use client"\` only when the file needs state, an effect, an event
handler or a browser API. It is a boundary, not a label: everything that file
imports goes to the browser too.

\`"use server"\` is a different thing and not the opposite. It marks a module
whose exports may be **called from** the browser — a server action.

\`\`\`ts
'use server'
export const createPost = client.input(schema).handler(async ({ input }) => …)   // callable from a client component
\`\`\`

Do not put \`"use server"\` at the top of a page to make it a server component.
It already is one.

A callback that a timer, a subscription or a listener calls and that must see
the latest props is \`useEffectEvent\` from React, not a ref you assign every
render. An Effect Event is never a dependency: leave it out of the array. The
engine's own hooks are written this way.

## Reading the request

\`cookies()\`, \`headers()\` and \`searchParams()\` come from
\`@rsc-kit/core/request\` and are **async**. So are a page's \`params\` and
\`searchParams\` props, and an api route's.

Reading any of them makes the page render per request instead of being frozen
at build time. That is usually correct — just know that it is the trade.

\`await connection()\` says "render this per visitor" deliberately, when
nothing else in the page happens to say it.

## Startup

\`${o.sourceDir}/instrumentation.ts\` runs once before anything else — at
startup on a server, at the first request on a Worker — and the entry imports
it before any page. ${
    o.env
      ? 'It imports \`./env\`, so a missing or malformed variable stops the server from starting rather than reaching a visitor. '
      : ''
  }Put once-per-process setup there (\`register()\` may be async, and the first
render waits for it). Do not import a bootstrap module from pages to get the
same effect; it depends on nobody forgetting.

A release step or a worker is a file in \`${o.sourceDir}/commands\` with a default
export — \`export default async (args: string[]) => 0\` — run as \`./app migrate\`
from the compiled binary or \`node .output/server/commands.mjs migrate\` from a
plain build. It shares the app's code, so there is no second entry point or
binary to write. The return value is the exit code, and \`instrumentation.ts\` is
imported, and its \`register()\` run, for a command only if it exports
\`register = true\`: any other validates the environment it imports itself. A worker's second argument is
\`{ signal, deadline }\` (\`CommandContext\`, from \`@rsc-kit/core/commands\`): loop on
\`signal.aborted\`, and read \`context.deadline\` when needed, never destructure it.
Keep \`--splitting\` in the \`compile\` script: it is what lets a worker hold a stop that arrives while Bun parses the binary. Never run a command as
\`node .output/server/index.mjs migrate\`: that is the server, and it starts.

${
  o.pwa
    ? `## Installable

\`offline: true\` is on and \`${o.sourceDir}/app/manifest.ts\` declares the app. Icons are
files in \`${o.sourceDir}/app\` found by name (\`icon-192.png\`, \`icon-512.png\`,
\`icon-maskable-512.png\`, \`apple-icon.png\`) - replace them, do not list them.
\`${o.sourceDir}/app/offline/page.tsx\` must stay static. Nothing processes images.

`
    : ''
}${
    o.press
      ? `## The admin panel

The panel is \`@rsc-kit/press\`: a screen is a **resource**, one file that says
its table, form, filters and actions. Press draws the pages. Do not write a
list, a form or a delete dialog by hand under \`${o.sourceDir}/app\`.

- **Read \`how_to({ topic: 'press' })\` first**, and
  https://docs.rsc-kit.dev/press/ for the guides: tables, forms, fields,
  records, data sources, sign-in and testing.
- **To add a screen**: add its table to the database schema and make the
  migration, write a \`defineResource\` beside the others, and list it in the
  \`resources\` of \`definePanel\`. Its pages are already there:
  \`[resource]\` in the panel's directory draws every one of them.
- **Who may do what is decided on the server.** The panel's \`authorize\` is
  asked before every page, save, delete and action, and a resource's \`can\`
  after it. If the app names its resources in one roles file, a new one is
  refused until it is named there. Hiding a button is not a check.
- **The form is a schema**, and it runs on the server too. A rule that needs the
  database is refused in the source with \`ActionValidationError\`, under the
  field it is about.
- **An action on a row is a \`rowActions\` entry**, with \`when\` for the rows it
  is offered on, \`input\` for what it asks first and \`confirm\` for one that
  cannot be undone. Not a new page.
- **With \`tenancy\`, every record is one team's.** Its table names the team, and
  every query does too: a source reads \`context.tenant\`, and so does one of
  your own in a widget or an action. A query without it shows one team's
  records to another.
- **People, roles and passwords are Better Auth's**: call \`auth.api\`
  (\`createUser\` and \`banUser\` with its admin plugin, \`createInvitation\` and
  \`updateMemberRole\` with organizations) with the request's
  \`headers()\`. Never write its tables to add someone or change a password.
- **Test through \`panel.act\`**, which posts what the pages post: \`create\`,
  \`update\`, \`delete\`, \`row\`, \`bulk\` and \`resource\`. Test that it
  saves, that a bad value is refused under its field, and that a role without
  the right is refused: https://docs.rsc-kit.dev/press/testing/

`
      : ''
  }## Forms

Uncontrolled. Inputs keep their value in the DOM, an initial value is
\`defaultValue\`, and the action reads \`FormData\`. Do not write \`useState\` +
\`value\`/\`onChange\` per input.

Read a form with two words and nothing else: \`error('title')\` for a field's
error, \`field('title')\` to bind the one field whose value the UI must hold.
In a child component \`useForm()\` returns the same object. There is no
\`errors\` map, \`fieldState\` or \`useFormStatus\` to reach for.

A search box on the page it is on is a GET form whose \`action\` is that page:
the old results stay on screen until the new ones land, \`pending\` says it is
working, and Back returns to the query it left. Do not wrap it in your own state
or a Suspense key.

## Data

Fetch in a server component and await it. There is no loader and no
\`getServerSideProps\`.

Better still, do not await it — pass the promise to a client component and let
it \`use()\` the value. The shell paints immediately and the data streams into
the same response, with no request from the browser:

\`\`\`tsx
export default function Page() {
  const posts = getPosts()            // not awaited

  return (
    <Suspense fallback={<Skeleton />}>
      <List posts={posts} />          {/* "use client": use(posts) */}
    </Suspense>
  )
}
\`\`\`

For data the **browser** decides to fetch — a filter, a refresh — use TanStack
Query or SWR. This project does not ship a cache and should not grow one.

## Actions, and where the check goes

An action is a public endpoint. Anyone can call it directly, so the
authorisation check belongs **inside the action**, never in the component that
renders the button.

Every action is **declared**: built from a client with a check (\`.use()\`) -
guarded - or one that said \`.public()\` - anyone may call it, on purpose. A
plain exported function, or one from a client that said neither, fails the
build, warns in dev, and answers 404:

\`\`\`ts
'use server'
import { createActionClient, refuse } from '@rsc-kit/core/action'

const client = createActionClient()

export const authed = client.use(async ({ next }) => {
  const user = await currentUser()

  if (!user) refuse('Sign in first.', undefined, { status: 401 })

  return next({ ctx: { user } })
})

export const createPost = authed.input(schema).handler(async ({ input, ctx }) => …)
export const listPosts  = authed.query(async ({ ctx }) => …)
export const subscribe  = client.public().input(email).handler(async ({ input }) => …)
\`\`\`

\`.handler()\` is a mutation, \`.query()\` is a read sent as a GET. Both run
the middleware, so \`ctx.user\` is typed and non-null inside them.

**No schema, no input.** An action receives only what a schema checked:
\`.input(schema)\` for what the caller sends, \`.args(schema)\` for what
\`.bind()\` fixes (\`save.bind(null, id)\`). Without \`.input()\`, the
FormData a \`<form>\` posts is dropped; \`.input(formData)\` hands over the form
itself, for a handler that reads its own fields. The standalone \`query()\` is
gone: a read is \`client.query()\`.

\`createTestApp().anonymous()\` lists the guarded actions a stranger gets
past; \`.actions()\` lists them all, with who may call each.

Authorise on **identity, not arguments**. \`deletePost(id)\` that trusts the id
is an IDOR — the caller chooses the id.

Middleware in \`middleware.ts\` guards a route tree. It does **not** run for
actions, because an action renders no route.

## Urls are input

Export a schema beside the page or route and the values arrive parsed and typed:

\`\`\`ts
export const params = z.object({ slug: z.string().min(1) })
export const searchParams = z.object({ page: z.coerce.number().int().min(1).default(1) })
\`\`\`

\`PageProps<'/posts/[slug]'>\`, a global type, gives the page its props from its
route and these schemas. Bad \`params\` answer 404, bad \`searchParams\` reach the error boundary. Do
not hand-parse \`Number(searchParams.get('page'))\`.

Without a schema a page's \`searchParams\` is a \`Promise<URLSearchParams>\`:
\`(await searchParams).get('q')\`, never \`const { q } = await searchParams\`.
The typecheck fails a page whose props say otherwise.

## Api routes

\`${o.sourceDir}/app/**/route.ts\`, exporting \`GET\`, \`POST\` and so on.
A real \`Request\` in, a real \`Response\` out. Await \`params\`,
\`searchParams\` and \`body\` from the second argument - never
\`new URL(request.url).searchParams\`, which the build cannot see.

They run their directory's \`middleware.ts\`, and a \`GET\` that reads nothing
from the request is answered from disk.

## Live data

A section that names what it depends on refreshes in every open tab when
something says that changed - a webhook, a job, another visitor:

\`\`\`tsx
const ReposSection = section('repos', Repos, { refreshOn: ({ params }) => [\`team:\${params.team}:repos\`] })

export default ReposSection // named: an editor offers a call's default export as reposSection
\`\`\`

\`\`\`ts
await changed(\`team:\${team}:repos\`)   // after the write commits
\`\`\`

Name the data with ids, as narrowly as it changes. More than one process
needs a shared store, and production needs \`RSC_SIGNING_SECRET\` - declared
in \`env.ts\`, required in production, so a deploy without it fails at startup:
\`how_to({ topic: 'refresh-on' })\`, or the Live data guide.

## Things that are not this project

- No \`pages/\` directory, no \`_app\`, no \`getStaticProps\`.
- No \`next/link\`, \`next/image\` or \`next/navigation\` — use
  \`@rsc-kit/core/Link\` and \`@rsc-kit/core/navigate\`.
- No \`express\`/\`fastify\` server to write. Do not add one.
- Do not install a state manager to move data from server to client. Props and
  promises already cross that boundary.
`
}

/**
 * Project-scoped MCP config, which Claude Code reads from the project root
 * and asks the user to approve on first use. Nothing is installed: npx fetches
 * the server the first time an agent starts it. Other clients want the same
 * four lines in their own file.
 */
export function mcp(o?: Options): string {
  // bunx on a Bun project, npx elsewhere: the same server either way, but an
  // editor launching it should not need npm on a machine that has Bun, nor
  // Bun on one that runs the app on Node.
  const launcher =
    o && !runsOnNode(o) ? { command: 'bunx', args: ['@rsc-kit/mcp'] } : { command: 'npx', args: ['-y', '@rsc-kit/mcp'] }

  return (
    JSON.stringify(
      {
        mcpServers: {
          'rsc-kit': launcher,
        },
      },
      null,
      2,
    ) + '\n'
  )
}

/** What the README says about an app with pages. */
const pageGuide = (o: Options): string => `Freezing is part of \`build\`: it renders every page it can and stores the
result, so those pages are read off disk instead of rendered per visitor.
There is no switch to turn it off for the app; a page that must render per
request says \`await connection()\`, and the build names any page it could
not render.

## Where things go

    ${o.sourceDir}/app/layout.tsx     the root layout; owns <html>
    ${o.sourceDir}/app/page.tsx       /
    ${o.sourceDir}/app/styles.css     imported by the layout
    ${o.sourceDir}/components/        client components ("use client")
    ${o.sourceDir}/lib/               shared modules, and the action client
${dataReadme(o)}
A directory with a \`page.tsx\` is a route, so \`${o.sourceDir}/app/about/page.tsx\` is
\`/about\` with nothing to register. \`[slug]\` is a parameter, and
\`middleware.ts\` runs before anything at or below it renders; its default export is one
check or a list of them, run in order and stopping at the first refusal.

`

const mcpGuide = `
AI apps such as Claude and ChatGPT connect to \`/mcp\` and use the routes that
export \`mcp\`. Anyone can, until \`app/mcp/route.ts\` checks who is calling:
https://docs.rsc-kit.dev/guides/ai-tools/#who-is-calling
`

/** And about an api. */
const apiGuide = (o: Options): string => `Freezing is part of \`build\`: it calls every \`GET\` that reads nothing from
the request and stores the answer, so it is read off disk instead of worked
out per caller. One that must run each time says \`await connection()\`.

The OpenAPI document is at \`/openapi.json\`, derived from the routes and their
schemas.
${o.mcp ? mcpGuide : ''}
## Where things go

${apiPlaces(o)}${dataReadme(o)}
A directory with a \`route.ts\` is a url, so \`${o.sourceDir}/app/api/orders/route.ts\`
is \`/api/orders\` with nothing to register. \`[id]\` is a parameter, and
\`middleware.ts\` runs before anything at or below it.

A \`page.tsx\` makes a page the day you want one, with a \`layout.tsx\` beside the
first: https://docs.rsc-kit.dev/guides/routing/

`

export function readme(o: Options): string {
  const pm = o.host === 'node' ? 'npm run' : 'bun run'
  const what = o.api ? 'route' : 'page'
  const runtime = o.host === 'worker' ? 'Cloudflare Workers' : o.host === 'node' ? 'Node' : 'Bun'

  // A Worker is deployed rather than started, and only Bun compiles.
  const serve =
    o.host === 'worker'
      ? `${pm} preview     # wrangler dev, on workerd\n${pm} deploy      # nitro deploy --prebuilt`
      : `${pm} start       # serve on http://localhost:${PORT}`

  const compile =
    o.host === 'bun'
      ? `\n\n\`${pm} compile\` builds and then puts the whole application into
\`dist/app\` — engine, routes and assets, with Bun's runtime inside it. Run it
directly:

\`\`\`sh
./dist/app
\`\`\`

It builds first, so the binary is never a version behind your source.`
      : ''

  return `# ${o.name}

${o.api ? `An api built with rsc-kit, served by ${runtime}.` : `React Server Components, served by ${runtime}.`}

\`\`\`sh
${pm} dev         # vite — serves from source, no build step
${pm} build       # bundles, then freezes every ${what} it can
${serve}
\`\`\`

There is no server file here. \`vite.config.ts\` names a Nitro preset and the
server is built around your routes, into \`.output/\` — changing where this
deploys is changing that one string.${compile}

${o.api ? apiGuide(o) : pageGuide(o)}${dataSection(o, pm)}\`.rsc-kit/\` is the build's: the route types that make \`href\` checkable, and
the ambient declarations. Rewritten every build, and gitignored.

Docs: https://docs.rsc-kit.dev
`
}

/** The rows "Where things go" gains with a database. */
function dataReadme(o: Options): string {
  if (!hasDatabase(o)) return ''

  return `    ${o.sourceDir}/lib/database/      the database and its schema (Drizzle)
${o.auth ? `    ${o.sourceDir}/lib/auth.ts        Better Auth, and currentUser()\n` : ''}    database/migrations/   the SQL, written by db:generate
`
}

/** What a database asks of whoever runs or deploys the app. */
function dataSection(o: Options, pm: string): string {
  if (!hasDatabase(o)) return ''

  const command = o.host === 'bun' ? './dist/app migrate' : 'node .output/server/commands.mjs migrate'

  return `## The database

After a change to \`${o.sourceDir}/lib/database/schema.ts\`:

\`\`\`sh
${pm} db:generate   # writes the SQL into database/migrations
${o.db === 'postgres' ? `${pm} db:migrate    # applies it\n` : ''}\`\`\`

${
  o.db === 'postgres'
    ? `When deploying, run \`${command}\` before the new version starts. It
reads \`database/migrations\` from the directory it runs in, so deploy that
folder with the app.`
    : `The app applies new migrations when it opens the database. It reads
\`database/migrations\` from the directory it runs in, so deploy that folder
with the app, and keep \`DATABASE_FILE\` on a disk that outlives a deploy.`
}

\`.env\` was written for this machine and is not committed. Another machine
starts from \`.env.example\`.${
    o.env || o.auth || o.db === 'postgres'
      ? ` A build with no variables set${o.db === 'postgres' ? ', or no database to reach,' : ''} needs\n\`SKIP_ENV_VALIDATION=1\`; never set it for the server.`
      : ''
  }

`
}

/**
 * Typed environment variables, read once at startup.
 *
 * A missing or malformed variable is refused here, with its name, before
 * anything runs - not as an `undefined` three calls later. Server variables
 * never reach the browser; a client one has to carry the prefix, and is read
 * from import.meta.env, which is what Vite exposes there.
 */
export function env(o: Options): string {
  const lib = {
    zod: {
      imp: "import * as z from 'zod'",
      url: 'z.url()',
      str: 'z.string().min(1)',
      opt: "z.enum(['development', 'production', 'test']).default('development')",
    },
    valibot: {
      imp: "import * as v from 'valibot'",
      url: 'v.pipe(v.string(), v.url())',
      str: 'v.pipe(v.string(), v.minLength(1))',
      opt: "v.optional(v.picklist(['development', 'production', 'test']), 'development')",
    },
    arktype: {
      imp: "import { type } from 'arktype'",
      url: "type('string.url')",
      str: "type('string > 0')",
      opt: "type(\"'development' | 'production' | 'test' | undefined\")",
    },
  }[o.validation === 'none' ? 'zod' : o.validation]
  const own = variables(o)

  return `${lib.imp}
import { createEnv } from '@t3-oss/env-core'

// Read once, here, and refused with the variable named when one is missing
// or wrong - before anything runs, not as an undefined three calls later.
//
// Server variables stay on the server. A variable the browser may read has
// to start with VITE_. Add a variable: one line in the schema, and every
// reader is typed.
//
// Import this from server code. A client component reads its VITE_ value
// from import.meta.env directly: importing this file there ships the
// validator to the browser with it - about 20 kB gzipped for Zod, to read one
// string. The value is still checked here, when the app is built, and typed
// there from the list below.
const processEnv: Record<string, string | undefined> = typeof process === 'undefined' ? {} : process.env

const client = {
  // VITE_SITE_URL: ${lib.url},
}

// import.meta.env.VITE_SITE_URL, as a client component reads it.
declare global {
  interface ImportMetaEnv extends Record<keyof typeof client, string> {}
}

// The names go in the error, so the error page says them too; what is wrong
// with each is in the terminal. Never the values: some are secrets.
type Issues = readonly { readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] }[]

const refuse =
  (values: Record<string, unknown>) =>
  (issues: Issues): never => {
    console.error('Invalid environment variables:', issues)

    const names = [
      ...new Set(issues.map(({ path: [first] = [] }) => String(typeof first === 'object' ? first.key : first))),
    ]
    const said = names.map((name) => \`\${name} is \${values[name] ? 'not valid' : 'missing'}\`)

    throw new Error(\`Invalid environment variables: \${said.join(', ')}\`)
  }

// The build writes the VITE_ values into the browser's files, so they are
// checked in every build, SKIP_ENV_VALIDATION or not, and only as the build
// had them: one set on the server later never reaches the browser. A script
// that Vite does not run has no import.meta.env, and reads the process.
const built: Record<string, string | undefined> = { ...(import.meta.env ?? processEnv) }

const browser = createEnv({
  clientPrefix: 'VITE_',
  client,
  runtimeEnv: built,
  emptyStringAsUndefined: true,
  onValidationError: refuse(built),
})

const values: Record<string, string | undefined> = { ...processEnv, ...browser }

export const env = createEnv({
  extends: [browser],
  server: {
    NODE_ENV: ${lib.opt},
${
  own.length > 0
    ? own.map((v) => `    ${v.name}: ${lib[v.kind]},`).join('\n')
    : `    // DATABASE_URL: ${lib.url},\n    // SESSION_SECRET: ${lib.str},`
}
  },
  clientPrefix: 'VITE_',
  client: {},
  runtimeEnv: values,
  emptyStringAsUndefined: true,
  onValidationError: refuse(values),
  // A build machine without the server's variables: SKIP_ENV_VALIDATION=1
  // builds anyway, and the server that runs the build validates at startup.
  skipValidation: !!processEnv.SKIP_ENV_VALIDATION,
})
`
}

/**
 * The process bootstrap, written when the app validates its environment.
 *
 * env.ts refuses at import - and where that import happens decides who sees
 * the refusal. Imported by the first page that needs a variable, a missing
 * one is reported by that page, to that visitor, after the server said it
 * was up. Imported here, the generated entry evaluates this file before any
 * page module and awaits register() before the first request, so a server
 * with a bad environment does not start. Next names the file the same.
 */
export function instrumentation(o: Options): string {
  const data = hasDatabase(o)
  const postgres = o.db === 'postgres'

  return `// Runs once, before anything else: on a server at startup, on a Worker
// when its first request arrives. The entry imports this file first, so a
// package configured here is configured before any page module evaluates.
${
  o.env
    ? `//
// env.ts validates on import. Importing it here means a missing variable
// stops the server from starting rather than reaching a visitor as a page
// that fails three calls later.
import './env'
`
    : ''
}${data ? `import { closeDb${postgres ? ', ping' : ''} } from './lib/database'\n` : ''}
${
  postgres
    ? `// The first render waits for this. A built server that cannot reach the
// database stops here, so a wrong DATABASE_URL fails the deploy and not a
// visitor. The build runs it too: one with no database sets
// SKIP_ENV_VALIDATION=1.
export async function register() {
  if (!process.env.SKIP_ENV_VALIDATION) await ping()
}
`
    : `// Anything asynchronous the app needs before its first request - warming a
// connection, checking a migration - goes here. The first render waits for
// it. Read environment inside this function, not at the top of the module,
// if the app deploys to a Worker: a binding is only readable once a request
// has arrived.
export async function register() {}
`
}${
    data
      ? `
// Called as a built server stops, once the requests in flight are answered.
export async function shutdown() {
  ${postgres ? 'await ' : ''}closeDb()
}
`
      : ''
  }`
}

/** What db:seed reads and the app does not, so they are not in env.ts. */
const seedLines = `# Who db:seed makes the first admin. With no password given it makes one and
# prints it, so a database seeded again has a new one.
# ADMIN_EMAIL=${ADMIN_EMAIL}
# ADMIN_PASSWORD=
`

/** The example beside it - the one file that is committed. */
export const envExample = (o: Options): string => `# Copy to .env and fill in. Server variables never reach the browser;
# a browser-readable one starts with VITE_.${o.env ? ` The schema is ${o.sourceDir}/env.ts.` : ''}
#
# Not NODE_ENV. Vite sets it - development under \`vite\`, production under
# \`vite build\` - and a value written here overrides that: NODE_ENV=development
# in .env makes a production build emit React's development JSX runtime,
# which the production server does not have, and every page fails to render.
${hasDatabase(o) ? '\n' + variableLines(variables(o), true) : '# DATABASE_URL=\n# SESSION_SECRET=\n'}${o.press ? seedLines : ''}# VITE_SITE_URL=
`

/**
 * The action client every action and query is built from - for an app whose
 * actions are JavaScript. One place for the check, so a new action cannot be
 * written without it.
 */
export function actionClient(o: Pick<Options, 'auth'> = {}): string {
  return `'use server'

import { createActionClient, refuse } from '@rsc-kit/core/action'
${o.auth ? "import { currentUser } from './auth'\n" : ''}
// Every action and query in this app is built from one of these clients, so
// the check runs before the body and cannot be forgotten:
//
//   export const createPost = authedClient.input(schema).handler(async ({ input, ctx }) => …)
//   export const getPosts   = publicClient.query(async () => …)
//
// An action is a public endpoint - anyone can call it, with any arguments -
// so the check belongs here, never in the component that shows the button.
// Every action is built on one or the other, and the build fails on an export
// that is neither - publicClient is public because it says so, not by default.

const client = createActionClient()

/** Anyone may call it: public reads, a contact form. */
export const publicClient = client.public()

/** Only someone signed in; ctx.user is theirs inside the action. */
export const authedClient = client.use(async ({ next }) => {
  const user = await currentUser()

  if (!user) refuse('Sign in first.', undefined, { status: 401 })

  return next({ ctx: { user } })
})
${
  o.auth
    ? ''
    : `
/**
 * Who is calling - connect this to your session: read its cookie with
 * cookies() from '@rsc-kit/core/request', and look the user up. Until then
 * nobody is signed in, and authedClient refuses every call.
 */
async function currentUser(): Promise<{ id: string } | null> {
  return null
}
`
}`
}
