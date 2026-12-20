// File-based routing for React Server Components, as a Vite plugin.
//
// Host-agnostic by design: it discovers an app/ route tree, generates the three
// entries, and exposes a render contract over a global the host installs. What
// that global is called, and how a route declares dynamic props, are options —
// nothing here knows or cares which backend is driving it.
//
//   import { rscKit } from '<package>/vite'
//   export default defineConfig({ plugins: [rscKit(), react({ compiler: true })] })
//
// The plugin discovers the app/ route tree, generates the three entries that
// carry the route composition and the worker's render contract, and supplies
// the structural config (entries, output dirs, base). @vitejs/plugin-rsc is
// included here so it always runs before any react() layer the app adds.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  createReadStream,
} from 'node:fs'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import rsc, { getPluginApi } from '@vitejs/plugin-rsc'
import { loadEnv, parseAst } from 'vite'
import { hostSourceMap, withoutSources, type HostSource } from './hostSources.js'
import { formInputs, isMap } from './hostInputs.js'
import { tailwindSourceWarnings } from './tailwindSource.js'
import { stampDisplayNames } from './stableNames.js'
import type { PrerenderResult } from './prerender.js'
import { ACTIONS_FILE, REPORT_FILE, buildReport, type ActionsFile } from './buildReport.js'
import { actionRoutes, actionsReached, importedNames } from './actionRoutes.js'
import { contractPath, edgeGuarded, edgeMarker, edgeShells, edgeStatic } from './edgeShells.js'
import { EDGE, EDGE_HEADERS } from './headers.js'
import {
  claimDevServer,
  recordDevServerUrl,
  releaseDevServer,
  secondDevServerMessage,
  startedAtATerminal,
  waitForDevServer,
} from './devLock.js'
import {
  devContentSecurityPolicy,
  normaliseContentSecurityPolicy,
  type ContentSecurityPolicy,
  type ContentSecurityPolicyOptions,
} from './csp.js'
import { MANIFEST_PATH, manifestWarning, webManifest } from './webManifest.js'
import { ASSET_BASE, allAppAssets, assetFile, appAssets, headTags, shareImageUrls, typeOf } from './appAssets.js'
import { reactCacheImports } from './reactCache.js'
import { clientEntries, clientScanPlugin, engineClientEntries, opensUseServer, serverModules } from './clientEntries.js'
import { serverImportsOfClientPackages } from './clientImports.js'
import { automaticSitemap, METADATA_ROUTES, ROOT_FILES, rootFileType } from './metadataRoutes.js'
import { ownHosts } from './hostRouting.js'
import { matchRoute, specificity } from './routing.js'
import { unrollBarrelImports } from './barrelImports.js'
import type { MetadataRouteKind } from './metadataRoutes.js'
import { relativeShareUrls } from './metadataBase.js'
import { shadowedRootFileMessage, shadowedRootFiles } from './shadowedRootFiles.js'
import {
  hasUseSsr,
  serverRendererMessage,
  SERVER_RENDERER,
  ssrProxyModule,
  UseSsrError,
  withoutSsrDirective,
} from './useSsr.js'
import type { ClientLibraryImport } from './clientImports.js'
import type { AppAssets } from './appAssets.js'
import type { WebManifestOptions } from './webManifest.js'
import type { Plugin, PluginOption, ResolvedConfig, ViteDevServer } from 'vite'
import { backendFromEnv, backendHeaders, DEFAULT_HOST_CALL_PATH, hostCallPath, httpHostCalls } from './hostCalls.js'
import {
  BARE_COMMANDS_ENVIRONMENT,
  BARE_COMMANDS_MODULE_ID,
  type CommandEntryOptions,
  COMMANDS_MODULE_ID,
  bareCommandsModule,
  commandFiles,
  commandsEntry,
  commandsEntrySource,
  commandsModule,
  compileEntryWithCommands,
} from './commandFiles.js'
import type { CommandFile } from './commandFiles.js'
import {
  clientPackages,
  dependencyClientEntries,
  importsServerRenderer,
  packageDir as installedPackageDir,
  packageEntryInGraph,
  polyfillsToTrace,
  tracedPackage,
} from './clientPackages.js'
import type { ManifestIntercept, ManifestRoute, RouteManifest, RouteSegment } from './manifest.js'

export interface RscKitOptions {
  /** Project root. Defaults to RSC_PROJECT_ROOT, then cwd. */
  projectRoot?: string
  /** Directory holding the app/ route tree. Defaults to `src`. */
  sourceDir?: string
  /**
   * Say what built the site: `<meta name="generator" content="rsc-kit">` in
   * every document and `X-Powered-By: rsc-kit` on every response. The name
   * only, never the version - a version in every response is what a
   * vulnerability scanner filters on. On by default; `false` for a team
   * whose policy strips every framework identifier.
   *
   * `X-RSC-Kit: stored | rendered | shell` - how a response was answered, the
   * header a developer reads in the Network tab - is not this and is always
   * sent: it names no product, and a CDN rule or a check can key on it.
   */
  identify?: boolean
  /**
   * In `vite dev`, a badge in the corner of every page saying how production
   * will answer it - stored whole, a shell with holes streamed, kept by a
   * shared cache, or private - and what this render read that decides it:
   * `reads cookies() in Header`, `calls rpc("Shared.user")`. On by default;
   * `false` removes it. Never in a build: the code is loaded only by the dev
   * server.
   */
  devOverlay?: boolean
  /**
   * Response headers every page goes out with, fixed for the build - the
   * security headers an app would otherwise set in a root middleware:
   *
   *     rscKit({ headers: { 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff' } })
   *
   * Set on every response, and a middleware's own value for the same header
   * wins. Unlike a middleware, they keep a page cacheable at an edge: they are
   * the same for every request, so an edge sends them with the page itself.
   * That is also why only the headers the edge contract allows are accepted.
   */
  headers?: Record<string, string>
  /**
   * A Content-Security-Policy on every page, with what the page's own inline
   * code needs added by the engine: the hash of each inline script and style
   * in a page whose body is whole before it is sent (a stored page, a kept
   * one, a shell), and a nonce, new per response, on one that streams.
   *
   *     rscKit({ contentSecurityPolicy: { extend: { 'img-src': 'data:' } } })
   *
   * `{}` is a strict default: `default-src 'self'; base-uri 'self';
   * object-src 'none'; style-src-attr 'unsafe-inline'`. `extend` adds sources
   * to it; `directives` is a whole policy in its place. `reportOnly` sends
   * Content-Security-Policy-Report-Only instead. A static export carries it
   * as a `<meta>`. `vite dev` sends it too, with `'unsafe-eval'` for React's
   * development build. Not together with a Content-Security-Policy in
   * `headers`, which would be the same header twice.
   */
  contentSecurityPolicy?: ContentSecurityPolicyOptions
  /**
   * An OpenAPI document from the route tree, at `/openapi.json`.
   *
   * One path per route.ts, one operation per method export, parameters and
   * request bodies from the route's `params`, `searchParams` and `body`
   * schemas - a Standard Schema that describes itself as JSON Schema (Zod 4,
   * ArkType). A route under a middleware.ts gets a security requirement. A
   * route says the rest about itself with `export const openapi = { summary,
   * tags, responses }`; the document says its own with `info`, `servers`,
   * `security`. An api route the build stores, without middleware.
   *
   * The page that reads it is Scalar's: `renderApiReference({ config: { url:
   * '/openapi.json' } })` from @scalar/client-side-rendering, returned as an
   * HTML Response from a route.ts. Not @scalar/nextjs-api-reference, whose
   * peer dependency installs all of Next.js.
   */
  openapi?:
    | boolean
    | {
        path?: string
        /** `'declared'` describes only the routes that export `openapi`. Default `'all'`. */
        include?: 'all' | 'declared'
        info?: { title?: string; version?: string; description?: string }
        servers?: { url: string; description?: string }[]
        security?: Record<string, string[]>[]
        components?: Record<string, unknown>
        tags?: { name: string; description?: string }[]
      }
  /**
   * Unroll named imports from a barrel package on the server, in development.
   *
   * `import { ArrowRight } from 'lucide-react'` reaches a file that re-exports
   * fifteen hundred icons, one module each; the browser gets the package
   * pre-bundled, the server environments do not, so Vite loaded every icon
   * module on the first request. The import is rewritten to the module that
   * owns the name, read from the barrel itself. On by default; `false` to
   * leave imports as written.
   */
  barrelImports?: boolean
  /**
   * The site's own hosts, beyond the one in the root layout's metadataBase.
   *
   * A request from any other host is routed with the host in front of the
   * path: `admin.example.com/users` reaches `app/admin/users/page.tsx`, the
   * file `example.com/admin/users` reaches by path; `acme.example.com/`
   * reaches `app/[domain]/page.tsx` with `domain: "acme"`, and a custom
   * domain `acme.com/` the same file with `domain: "acme.com"`. The site's
   * own hosts keep path routing, so an app adds tenants without moving a
   * file. `www.` of each is its own too. With no metadataBase and nothing
   * here, every host is the site's own and nothing is prepended.
   */
  hosts?: string[]
  /**
   * Serve the app from a service worker, so it survives a reload with no
   * network at all.
   *
   * Everything else this engine keeps — held pages, the prefetch cache — lives
   * in one page's memory. Reload with no network and the browser shows its own
   * error page: no script runs, so nothing cached in JavaScript is reachable.
   * A worker is the only thing on the other side of that line.
   *
   * Off by default. It changes what a visitor sees when your deploy is broken,
   * which is not a decision to make for someone.
   */
  offline?: boolean
  /**
   * Whether a stored page - whole or a shell - gets its stylesheet inlined
   * into the document, so the first paint waits on no request but the
   * document itself.
   *
   *   'auto'   inline when the sheet is at most 10 kB gzipped (the default)
   *   false    never - keep the link, and let the browser cache one file
   *            across every page; the choice for a site of many small pages
   *   true     always, whatever the size
   *   number   your own cap, in gzipped bytes
   *
   * A page that hydrates keeps its link as well, as `media="print"`: React
   * looks for it by href and would fetch it again if it were gone. The
   * browser loads it at the lowest priority without blocking a paint. A page
   * rendered per request is not stored, and keeps its link.
   */
  inlineStylesheets?: 'auto' | boolean | number
  /**
   * Run the project's own typecheck as part of `vite build`, and fail the
   * build on an error. On by default when the project has a `tsconfig.json`
   * and `typescript` installed; `false` turns it off.
   *
   * A build that bundles a `<Link href="/nowhere">` and stores every page
   * has produced a broken site that looks finished. The route types exist so
   * that link is an error - but Vite never typechecks, so the error only
   * showed for whoever ran `tsc` separately. `next build` typechecks for the
   * same reason.
   */
  typecheck?: boolean
  /**
   * The most a server action body may be, in bytes. 8 MB unless set.
   *
   * Arguments and uploaded files arrive in one body, read whole before the
   * action runs; over this the answer is 413 before a byte is kept. Raise it
   * for an app that uploads larger files through actions.
   */
  maxActionBody?: number
  /**
   * Other sites allowed to post to this app: `['https://admin.example.com']`.
   *
   * An action, a query, a form, or a POST, PUT, PATCH or DELETE to a
   * route.ts, sent by a browser from any other origin, is answered 403. A
   * caller that is not a browser - a webhook, a server - is never refused.
   */
  trustedOrigins?: string[]
  /** Where the server bundles and generated entries go. Defaults to `.rsc-kit`, beside the types; leave it there. */
  outDir?: string
  /**
   * A file the dev server writes its own url into, and removes on shutdown.
   *
   * Laravel's convention, and the reason it is worth adopting: a dev server
   * picks its port at runtime — 5173 is the most contended port on a developer's
   * machine, and Vite silently moves to the next free one — so anything holding
   * a fixed url is wrong the moment a second project is running. A backend that
   * reads this file follows the server instead of guessing at it.
   */
  hotFile?: string
  /**
   * Packages the server bundles import at runtime rather than inline.
   *
   * For a dependency with a native binary, one that spawns a process, or one
   * that reads files beside itself - anything a bundle breaks. A default list
   * covers the usual ones (sharp, bcrypt, better-sqlite3, prisma, puppeteer,
   * ...); this adds to it. Nitro traces an external package into
   * .output/server/node_modules with its binaries, so the deployment is still
   * one directory.
   */
  serverExternalPackages?: string[]
  /**
   * Where `rpc()` goes while `vite dev` is serving.
   *
   * Each part defaults to the environment: RSC_BACKEND, then APP_URL, for the
   * backend; RSC_HOST_CALL_SECRET for the secret; RSC_HOST_CALL_PATH for the
   * path. A Laravel app's .env already has the first two, which is the
   * difference between "configure the dev server" and "it works".
   *
   * `endpoint` and `secret` are the dev server's alone: a built server reads
   * its backend from the process it runs in, so a build carries no address
   * and no secret. `path` is the backend's own route and is built in.
   */
  hostCall?: { endpoint?: string; secret?: string; path?: string }

  /**
   * Where the dev server hands a url it does not own.
   *
   * The route tree is only part of an application: /login, a Blade page, a
   * webhook and an uploaded file under /storage all belong to the backend. So
   * in development this origin is the whole app rather than the RSC half of
   * it, and a browser can sit on it instead of on a proxy in front of it.
   *
   * Defaults to the same place host calls go — RSC_BACKEND, then APP_URL —
   * because a second setting that could disagree with the first is a bug
   * waiting to be filed. `false` restores the plain 404.
   *
   * The built server forwards too — the entry that carries this is the one
   * Nitro bundles — and reads the origin from the process it runs in, as
   * host calls do, so a build carries no address. The name predates that: it
   * was the dev server's alone before Nitro built the server from the same
   * entry.
   */
  devFallback?: string | false

  /**
   * Paths that belong to the backend, whatever page would also match them.
   *
   * A url nothing here owns is handed to the backend, but a page that matches
   * is this app's: a dynamic root route such as `[team]/[app]` matches every
   * two-segment url, renders, says `notFound()` - and a page that said that is
   * never forwarded, so `/gitlab/connect` was the not-found page and the
   * backend never saw it. Naming the prefixes the backend owns forwards them
   * before any page is matched:
   *
   *     rscKit({ backendPaths: ['/auth', '/github', '/gitlab'] })
   *
   * Each is a prefix at a segment boundary - `/auth` is `/auth` and everything
   * under it, never `/authors` - and every method goes, a POST as a GET. A
   * team called `auth` is then unreachable, which is the price of the name.
   * Without a backend where this runs, such a url is this app's not-found page.
   *
   * A whole segment in brackets is any one segment: `/login/[provider]` is
   * `/login/google` and what is under it, and not `/login` itself. Not the
   * first segment, and a page it would cover stops dev and the build.
   */
  backendPaths?: string[]

  /**
   * Top-level directories served on their own subdomain, and only there:
   * `['merchant']` puts `app/merchant/orders/page.tsx` on
   * `merchant.example.com/orders`.
   *
   * A subdomain is routed without being named here - `merchant.example.com`
   * reaches app/merchant either way. Naming it makes that url the page's
   * only one: `example.com/merchant/orders` answers 301 to it, a `Link`,
   * `visit()` or `redirect()` to `/merchant/orders` goes there, a root path
   * written on the subdomain goes back to the site, and the build's route
   * table says so for a backend that names routes (Laravel's `route()`).
   * Needs the site's host (`hosts`), and a directory of that name.
   */
  subdomains?: string[]

  /**
   * This package's directory, holding the client runtime the browser entry
   * imports. Vite stages configs through node_modules/.vite-temp, so
   * import.meta.dir is not this file's real location by the time the plugin
   * runs — a host invoking the build out of process passes the real path
   * through RSC_PACKAGE_DIR.
   */
  packageDir?: string
  /**
   * Name of the global the host installs for calling its own functions from a
   * server component — `await rpc('getUser', id)`. The mechanism is
   * host-agnostic; only the name is a convention, so a host that prefers
   * something else can say so.
   */
  hostGlobal?: string
  /**
   * What the build produces.
   *
   *   'server'  the default: pages are served by a host, and a payload is
   *             asked for with a header on the page's own url.
   *   'export'  files any static host can serve. Payloads get addresses of
   *             their own, because a host serving files cannot act on a
   *             header, and the client is built to ask for those instead.
   */
  output?: 'server' | 'export'
  /** Where an exported site is written, relative to the project root. */
  exportPath?: string
  /**
   * Functions the host exposes to the app as server actions, by module and
   * then by export: `{ "orders": { "create": "Orders.create" },
   * "send-invite": { "default": "SendInvite" } }`.
   *
   * The build writes a "use server" module for each under `server-actions/`
   * in the source directory - `server-actions/orders.ts` exporting `create` -
   * each export calling the host global with its target, so app code imports
   * an ordinary async function and never names the transport:
   * `import * as orders from './server-actions/orders'`, then `orders.create`.
   * Discovery belongs to the host, whose functions these are; only the
   * rendering is here, because the modules land beside the app's source and
   * that path is the build's.
   *
   * A host whose functions are already JavaScript passes nothing.
   */
  hostActions?: HostActions
  /**
   * Who may call each of `hostActions`, by target: `"guarded"` (a check runs
   * before it, on the host) or `"public"` (anyone, on purpose). Required for
   * every target, as the manifest's `standings` is: an action that is
   * neither fails the build. Added to the manifest's, so a host whose stubs
   * are not the build's says here what each is.
   */
  hostStandings?: Record<string, HostStanding>
  /**
   * The backend's command that writes its manifest, run as dev or a build
   * starts so the manifest cannot go stale:
   *
   *     rscKit({ hostManifest: { command: ['go', 'run', './cmd/api', 'rsc-manifest'] } })
   *     rscKit({ hostManifest: { command: ['php', 'artisan', 'rsc:host-manifest'] } })
   *
   * It writes rsc-host.json: the actions the build makes stubs for, and the
   * names rpc() may be called with. Run once per process, from `cwd`
   * (default: the project root). A failure fails a build; under dev it is
   * reported and the manifest already on disk is used.
   */
  hostManifest?: {
    command: string[]
    cwd?: string
    /**
     * Where the backend's source is, relative to the project root, so the
     * dev server runs the command again when it changes: `['backend']`, or
     * `['app/Rsc']`. Without it the manifest is written once, as dev starts,
     * and a function added to the backend is not typed until the next start.
     */
    watch?: string[]
    /**
     * How the build asks the backend what rpc() answers. The arguments the
     * manifest names, added to `command`, unless given here: a whole command
     * - `['./api', '-calls']` - or false to ask nothing, so every page that
     * calls rpc() streams it.
     */
    calls?: string[] | false
  }
}

// Resolved once per rscKit() call. One build runs in one process, so these are
// module state rather than threaded through every helper.
let projectRoot: string
let sourceDir: string
let inlineStylesheets: 'auto' | boolean | number = 'auto'
let resolvedConfig: ResolvedConfig | null = null

/** Server files importing a client library, read off the rsc graph when it is built. */
let clientLibraryImports: ClientLibraryImport[] = []

/**
 * The Nitro preset this build targets, from the module's setup, for the
 * decisions buildApp makes about where stored pages can live.
 */
let nitroPreset: string | null = null

/** Set by Nitro's setup of a built server, which asks for the commands before Vite has resolved. */
let nitroBuilding = false

/**
 * Where Nitro writes this build, from the module's setup. The preset decides
 * it: `.output/server` on node, bun and Workers, a function directory on
 * Vercel (`.vercel/output/functions/__server.func`) and Netlify, `_worker.js`
 * on Cloudflare Pages. What the server reads at runtime goes in `serverDir`,
 * because that is what the platform deploys as the server; what a deploy
 * reads goes in `dir`. Neither is derivable from Vite's client outDir.
 */
let nitroOutput: { dir: string; serverDir: string; publicDir: string } | null = null

/**
 * Where the build's manifests for a deploy go - rsc-kit.json, edge.json,
 * files.json: Nitro's output directory, unless that is the public one
 * (Cloudflare Pages serves all of `dist`), when they would be published;
 * then `.output/` at the app root, where the docs say they are.
 */
function deployManifestDir(projectRoot: string, output: { dir: string; publicDir: string }): string {
  const inside = relative(output.publicDir, output.dir)

  return inside === '' || (!inside.startsWith('..') && !isAbsolute(inside)) ? join(projectRoot, '.output') : output.dir
}

/** The mode this build bakes in, for the process that runs it. See nodeEnvPlugin. */
let builtNodeEnv: 'development' | 'production' = 'production'

/** `src/commands`, read once per build; null until asked. See buildCommands(). */
let commandsFound: CommandFile[] | null = null

/**
 * What the entries that run a command need from the build: the commands, and
 * the polyfills the server loads in a Nitro plugin that a command does not go
 * through. Only the ones the app's graph has, as the plugin does.
 */
function commandEntryOptions(): CommandEntryOptions {
  return {
    commands: buildCommands(),
    nodeEnv: builtNodeEnv,
    polyfills: FIRST_POLYFILLS.filter((name) => packageEntryInGraph(projectRoot, name) !== null),
  }
}

/**
 * The presets whose output is a process that Node or Bun starts: where a
 * command runs. Every other preset is a platform that starts the app itself -
 * a function, a Worker - and a release step there is not the app's to run.
 */
const COMMAND_PRESETS = /^(?:bun|node|node[-_]server|node[-_]cluster)$/

/**
 * The app's commands, for a build that has a process to run them in.
 *
 * Decided once, the first time the bundle asks, and every later step reads the
 * same answer: the table in the bundle, `commands.mjs`, the compile entry and
 * `.output/rsc-kit.json` cannot disagree about what is there.
 *
 * Not the dev server, which has no output to run one from - a command there is
 * `bun src/commands/<name>.ts`. Not a Worker: its bundle targets workerd, where
 * the packages a release step wants (a database driver, `node:child_process`)
 * either resolve to a different build or not at all, so a command that ran there
 * would run something other than what was written. And not a preset this has not
 * been run on: it says so, rather than writing an entry for a layout it has not
 * seen.
 */
function buildCommands(): CommandFile[] {
  if (resolvedConfig?.command !== 'build' && !nitroBuilding) return []
  if (commandsFound) return commandsFound

  const { commands, ignored } = commandFiles(sourceDir)

  for (const { path, reason } of ignored) log(`${relative(projectRoot, path)} is not a command: ${reason}.`)

  if (commands.length && !(nitroPreset && COMMAND_PRESETS.test(nitroPreset))) {
    const names = commands.map((c) => c.name).join(', ')

    log(
      nitroPreset?.startsWith('cloudflare')
        ? `src/commands is not built for a Worker (${names}): the bundle runs on workerd, which is not where a release step runs. Run the file itself, or wrangler.`
        : `src/commands is built for the bun and node presets, and this build is ${nitroPreset ? `for ${nitroPreset}` : 'not using a Nitro preset'} (${names}). Run the file itself from CI.`,
    )

    return (commandsFound = [])
  }

  return (commandsFound = commands)
}

/**
 * Modules a runtime provides and no bundle should try to carry.
 *
 * Bun's, and the Workers runtime's: `cloudflare:workers` is where a Worker
 * reads its bindings - `import { env } from 'cloudflare:workers'` for the
 * D1 database or the R2 bucket wrangler.jsonc names - and a bundle that
 * tried to resolve it at build time found nothing to resolve. Import it
 * where the code runs on Workers; a `vite dev` under Bun or Node has no such
 * module, so an app that also runs there imports it lazily, behind the
 * check for the runtime.
 */
const RUNTIME_BUILTINS = ['bun', /^bun:/, /^cloudflare:/]

/**
 * Packages the server bundles import rather than inline, by default.
 *
 * Each of these ships a native binary, spawns one, or reads files relative to
 * its own location - none of which survives being rolled into a bundle. Left
 * external, Nitro traces them into .output/server/node_modules with their
 * binaries, and the built server imports them the way the package expects.
 * Next keeps the same list under serverExternalPackages, for the same reason.
 * `rscKit({ serverExternalPackages })` adds to it.
 */
/**
 * Side-effect polyfills a dependency checks for at module evaluation, which
 * the generated entry imports before anything else when the project has
 * them. Bundler chunking does not keep an external import's place.
 */
const FIRST_POLYFILLS = ['reflect-metadata']

const DEFAULT_SERVER_EXTERNALS = [
  'sharp',
  'canvas',
  'bcrypt',
  'argon2',
  '@node-rs/argon2',
  '@node-rs/bcrypt',
  'better-sqlite3',
  'sqlite3',
  'libsql',
  '@libsql/client',
  '@prisma/client',
  'prisma',
  'puppeteer',
  'puppeteer-core',
  'playwright',
  'playwright-core',
  'jsdom',
  'node-pty',
  'onnxruntime-node',
  '@sentry/profiling-node',
  'pdfkit',
  'mongodb',
  'oslo',
  '@resvg/resvg-js',
  '@napi-rs/canvas',
  // Not native: a polyfill that must run before anything reads Reflect.getMetadata.
  // tsyringe, typeorm and inversify check for it at module evaluation, and a
  // bundler that splits them into their own chunk hoists that chunk's evaluation
  // above the polyfill's - so the check fails in a bundle that has the polyfill
  // in it. External, the import statement stays where the source put it, and
  // Node runs it first.
  'reflect-metadata',
]

/** A package name as a rollup external: the package and every subpath of it. */
function externalPackage(name: string): RegExp {
  return new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:/|$)')
}

function arrayOf<T>(value: T | T[] | null | undefined): T[] {
  return value == null ? [] : Array.isArray(value) ? value : [value]
}

/**
 * What a client chunk is called on disk.
 *
 * A "use server" module reaches the browser as a proxy - one stub per export
 * that calls the action by id - and the proxy keeps the file's identity, so
 * the bundler can name a chunk after it. When shared client code is merged
 * into that chunk the output has a file called `auth-actions-…js` in
 * public/assets: fifty kilobytes of UI components with the name of the
 * server file, which reads as a leak to anyone who looks. Nothing leaked -
 * the proxy holds ids, never bodies - but a name that says otherwise is a
 * bug. Such a chunk is called what it is.
 */
function clientChunkFileName(chunk: { name: string; facadeModuleId: string | null; moduleIds: string[] }): string {
  const table = resolvedConfig ? getPluginApi(resolvedConfig)?.manager?.serverReferences?.metaMap : undefined

  if (table && table.size > 0) {
    const bare = (id: string) => {
      const file = id.split('?')[0]!.split('/').pop() ?? ''

      return file.replace(/\.[^.]+$/, '')
    }
    const serverModules = new Set([...table.keys()].map(bare))
    const namedAfterServerModule =
      (chunk.facadeModuleId !== null && serverModules.has(bare(chunk.facadeModuleId))) ||
      (serverModules.has(chunk.name) && chunk.moduleIds.some((id) => bare(id) === chunk.name))

    if (namedAfterServerModule) return 'assets/client-[hash].js'
  }

  return 'assets/[name]-[hash].js'
}
let maxActionBody: number | undefined
let trustedOrigins: string[] | undefined
let outDir: string
let appDir: string
let genDir: string
let publicAssetsDir: string
/** Where generated ambient declarations go — `.rsc-kit` at the project root. */
let typesDir: string
let hotFile: string
let hostCallOptions: RscKitOptions['hostCall']
let packageDir: string
let backendPaths: string[] = []
let subdomains: string[] = []
let hostGlobal: string
/** 'server' or 'export' — see RscKitOptions.output. */
let output: string
/** Where an exported site is written. */
let exportPath: string
/**
 * Filename payloads are exported under, empty unless building for a static
 * host. Set, the client asks `<page>/<name>` for a payload instead of asking
 * for the page's own url with a header a static host cannot act on.
 */
let staticPayloads: string
/** Whether `vite build` freezes pages when it finishes — see RscKitOptions. */
let prerenderAfterBuild: boolean
/** True during `vite build --watch`, where re-rendering every route is noise. */
let isWatch = false
/** Whether a service worker is generated and registered — see options. */
let offline = false
let typecheck = true
let webManifestOptions: WebManifestOptions | null = null
/** The site's own hosts, from the root layout's metadataBase and rscKit({ hosts }). */
let siteHosts: string[] = []
let hostsOption: string[] = []
let barrelImports = true
let identify = true
/** Whether `vite dev` pages carry the render badge - see RscKitOptions.devOverlay. */
let devOverlay = true
/** RscKitOptions.headers, checked against the edge contract's allow list. */
let pageHeaders: Record<string, string> = {}
let contentSecurityPolicy: ContentSecurityPolicy | undefined
/** Whether this is `vite dev`, where the policy is devPolicy()'s. */
let devServer = false

/**
 * The policy the host is handed: in dev, the same one with what development
 * needs - see devContentSecurityPolicy - so a refusal shows while you work.
 */
function devPolicy(): ContentSecurityPolicy | undefined {
  if (!contentSecurityPolicy || !devServer) return contentSecurityPolicy

  return devContentSecurityPolicy(contentSecurityPolicy)
}
/** The dev server lock this process holds, once it holds one - see devLock.ts. */
let devLockDir: string | undefined
/** Resolved from RscKitOptions.openapi; null when off. */
let openapi: { path: string; document: Record<string, unknown> } | null = null
let foundAssets: AppAssets = {
  favicon: null,
  icons: [],
  appleIcon: null,
  appleSplash: [],
  screenshots: [],
  shareImages: {},
}
/** Host functions to generate stubs for — see RscKitOptions.hostActions. */
let hostActions: HostActions
/** What rpc() may be called with, from rsc-host-functions.json; null when the backend lists none. */
let hostFunctions: string[] | null = null
/** The backend's typed signatures, by function name, and the named types they refer to. */
let hostTypes: Record<string, HostSignature> = {}
let hostDefs: Record<string, JsonSchema> = {}
/**
 * The functions the backend can check without running: given `validate`, it
 * runs the guards and the validation and stops there. Only these are ever
 * sent a check - a backend that has never heard of one would run the call.
 */
let hostValidates: string[] = []
/** Who may call each backend action, from rsc-host.json - see hostStandings(). */
let hostActionStandings: Record<string, HostStanding> = {}
/**
 * Each action's input as JSON Schema, with the backend's own messages, by
 * function: what `<Form>` checks in the browser - see js/formSchemas.ts.
 */
let hostSchemas: Record<string, HostFormSchema> = {}
/** Where the backend wrote each function, when it says. */
let hostSources: Record<string, HostSource> = {}
/** The command a build asks what rpc() answers; see hostManifest.calls. */
let hostCallsCommand: { command: string[]; cwd: string } | null = null
/**
 * The manifest commands run in this process, by project and command.
 *
 * Once, not on every config load: a dev server reloads its config when the
 * manifest changes, and running the command again there rewrote the file it
 * had just restarted for - a restart that never ended.
 */
const hostManifestRan = new Set<string>()

/**
 * This file's directory.
 *
 * Not `import.meta.dir`, which is Bun-only: Vite bundles the config and runs it
 * under Node, where that is undefined and the path resolution below throws
 * before the build starts. Reached whenever RSC_PACKAGE_DIR is unset — which is
 * the ordinary case for an app that installs the engine from npm and runs
 * `vite build` itself.
 */
/** This package's version, as published - what an AGENTS.md section is compared with. */
const PACKAGE_VERSION: string = (() => {
  try {
    return (
      (
        JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf-8')) as {
          version?: string
        }
      ).version ?? ''
    )
  } catch {
    return ''
  }
})()

/**
 * Say, once, when AGENTS.md's rsc-kit section is from an older rsc-kit than
 * this one - so an agent is not left following rules that have moved on.
 * Stamped sections only: an unstamped one is from before stamps, and says so.
 */
function agentsNotice(root: string): void {
  let text: string

  try {
    text = readFileSync(join(root, 'AGENTS.md'), 'utf-8')
  } catch {
    return
  }

  const at = text.indexOf('<!-- rsc-kit:start')

  if (at === -1) return

  const line = text.slice(at, text.indexOf('-->', at))
  let stamped = ''

  try {
    stamped = (JSON.parse(line.slice('<!-- rsc-kit:start'.length).trim() || '{}') as { version?: string }).version ?? ''
  } catch {
    // An unreadable stamp is as good as none.
  }

  if (stamped && (stamped === PACKAGE_VERSION || !PACKAGE_VERSION)) return

  console.log(
    `\n  rsc-kit: AGENTS.md has the rules of ${stamped ? `rsc-kit ${stamped}` : 'an earlier rsc-kit'}; this is ${PACKAGE_VERSION || 'a newer one'}.` +
      `\n  Bring them up to date: bunx rsc-kit agents   (review the change in git)\n`,
  )
}

/** This package's name, for excluding it from dep optimization. */
const PACKAGE_NAME: string = (() => {
  try {
    const manifest = JSON.parse(
      readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf-8'),
    ) as { name?: string }

    return manifest.name ?? '@rsc-kit/core'
  } catch {
    return '@rsc-kit/core'
  }
})()

function thisDir(): string {
  return dirname(fileURLToPath(import.meta.url))
}

/** The file a backend writes its action names into. */
const HOST_FILE = 'rsc-host.json'
/**
 * The folder of "use server" modules of the backend's action stubs, in the
 * source directory: one module per class, `server-actions/billing/invoices.ts`
 * for `Billing/Invoices`. The build's own - it writes every file in it and
 * removes the ones a backend no longer has.
 */
const HOST_ACTIONS_DIR = 'server-actions'
/** What every module the build writes there starts with - and what it removes by. */
const HOST_ACTIONS_HEADER = '// @generated — do not edit. Written by the RSC build from the host action map.'

/** The backend's actions by module - its path under server-actions/ - and then by export. */
export type HostActions = Record<string, Record<string, string>>

const HOST_MODULE_PATH = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/
const JS_IDENTIFIER = /^[A-Za-z_$][\w$]*$/
// Fine as a property - orders.delete - and not as a function's name, so
// these are declared under another and exported under their own.
const JS_RESERVED = new Set(
  (
    'break case catch class const continue debugger default delete do else enum export extends false finally for ' +
    'function if import in instanceof new null return super switch this throw true try typeof var void while with ' +
    'yield let static implements interface package private protected public await arguments eval'
  ).split(' '),
)

/**
 * The action map, checked: a module path of lowercase words, and exports that
 * are identifiers or `default`. The flat `{ jsName: target }` of before is
 * named as such - read as modules it would write nothing and say nothing.
 */
function checkHostActions(actions: unknown, from: string): HostActions {
  if (!isMap(actions))
    throw new Error(`[rsc-kit] ${from}: "actions" must be an object of { module: { export: "Function.name" } }.`)

  for (const [module, exports] of Object.entries(actions)) {
    if (typeof exports === 'string') {
      throw new Error(
        `[rsc-kit] ${from} lists actions the old way ({ "${module}": "${exports}" }). Actions are one module per class now - ` +
          `{ "orders": { "create": "Orders.create" } } - so update the backend's adapter and run its manifest command.`,
      )
    }

    if (!HOST_MODULE_PATH.test(module)) {
      throw new Error(
        `[rsc-kit] ${from}: "${module}" is not a module path - lowercase words joined by dashes, folders by slashes.`,
      )
    }

    if (!isMap(exports))
      throw new Error(`[rsc-kit] ${from}: actions["${module}"] must be an object of { export: "Function.name" }.`)

    for (const [name, target] of Object.entries(exports)) {
      if (!JS_IDENTIFIER.test(name))
        throw new Error(`[rsc-kit] ${from}: "${name}" in "${module}" is not a name JavaScript can export.`)
      if (typeof target !== 'string')
        throw new Error(`[rsc-kit] ${from}: actions["${module}"]["${name}"] must be a function name.`)
    }
  }

  return actions as HostActions
}

/** The `.ts` files under a folder, at any depth. */
function tsFilesUnder(dir: string): string[] {
  if (!existsSync(dir)) return []

  return readdirSync(dir, { recursive: true, encoding: 'utf-8' })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => join(dir, f))
}

/**
 * What the backend offers the app, read from a file it wrote:
 *
 *     {
 *       "actions": { "ordersCreate": "Orders.create" },
 *       "functions": ["Orders.create", "Orders.recent"]
 *     }
 *
 * `actions` are the server actions the build writes "use server" stubs for,
 * by JavaScript name. `functions` are the names rpc() may be called with,
 * which the build turns into a type so a misspelt one fails the typecheck.
 *
 * A file rather than an environment variable, because the backend no longer
 * drives the build - `vite build` does. Discovery has to stay where the code
 * is (reflection through Composer's autoloader finds what a class inherits; a
 * regex would silently miss every inherited action), but the handoff is just
 * names, and a JSON file is something any language can write:
 *
 *     php artisan rsc:host-manifest
 *     go run ./backend -manifest rsc-host.json
 *
 * Absent is not an error: a backend-less app has no file. `hostManifest`
 * runs the command as dev or a build starts.
 */
/** A JSON Schema, the subset a backend describes its types with. */
type JsonSchema = Record<string, unknown>

/** A typed backend function: its positional parameters and its result. */
interface HostSignature {
  params: JsonSchema[]
  /** How many trailing parameters may be left out. */
  optional?: number
  /** The element type of a variadic last parameter. */
  rest?: JsonSchema
  /** Absent when it returns nothing. */
  result?: JsonSchema
}

/** One action's entry under `schemas` in rsc-host.json. */
export interface HostFormSchema {
  schema: JsonSchema
  /** Field path (`*` for any list index), then JSON Schema keyword, to a message. */
  messages?: Record<string, Record<string, string>>
}

/**
 * `schemas` as the backend wrote it, or a loud refusal. A schema that is not
 * an object, or messages that are not strings, would load in the browser and
 * then check nothing, or say nothing - a form quietly less checked than the
 * backend says it is.
 */
/** @internal */
export function checkHostSchemas(raw: unknown, functions: string[] | null): Record<string, HostFormSchema> {
  // An empty map is an empty list to PHP's json_encode.
  if (raw === undefined || (Array.isArray(raw) && raw.length === 0)) return {}

  const fail = (why: string): never => {
    throw new Error(`[rsc-kit] ${HOST_FILE}: ${why}`)
  }

  if (!isMap(raw)) fail('"schemas" must map a function name to { schema, messages }.')

  for (const [name, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (functions && !functions.includes(name))
      fail(`"schemas" names ${name}, which is not one of the backend's functions.`)
    if (!isMap(entry) || !isMap(entry.schema))
      fail(`"schemas"."${name}" must be { schema: <a JSON Schema object>, messages? }.`)

    const messages = (entry as Record<string, unknown>).messages

    if (messages !== undefined && !(Array.isArray(messages) && messages.length === 0)) {
      const ok =
        isMap(messages) &&
        Object.values(messages).every(
          (m) =>
            (Array.isArray(m) && m.length === 0) || (isMap(m) && Object.values(m).every((t) => typeof t === 'string')),
        )

      if (!ok) fail(`"schemas"."${name}".messages must map a field to { keyword: message }.`)
    }
  }

  return Object.fromEntries(
    Object.entries(raw as Record<string, { schema: JsonSchema; messages?: unknown }>).map(
      ([name, { schema, messages }]) => [
        name,
        isMap(messages) && Object.keys(messages).length > 0
          ? {
              schema,
              messages: Object.fromEntries(Object.entries(messages).filter(([, m]) => isMap(m))) as Record<
                string,
                Record<string, string>
              >,
            }
          : { schema },
      ],
    ),
  )
}

/**
 * Who may call each backend action, as the backend declared it: `guarded` (a
 * check runs before it - Laravel's guards, Go's) or `public` (anyone, on
 * purpose). Every action has one, the rule the engine holds its own actions
 * to (action.ts, ActionStanding): a backend that does not say is one from
 * before the rule, and its actions are not built rather than assumed safe.
 */
export type HostStanding = 'guarded' | 'public'

/** @internal */
export function hostStandings(
  actions: HostActions,
  raw: unknown,
  source: 'manifest' | 'option' = 'manifest',
): Record<string, HostStanding> {
  const where = source === 'manifest' ? HOST_FILE : 'rscKit({ hostStandings })'
  const targets = [...new Set(Object.values(actions).flatMap((exports) => Object.values(exports)))].sort()

  if (raw !== undefined && !isMap(raw)) {
    throw new Error(
      `[rsc-kit] ${where}: ${source === 'manifest' ? '"standings" ' : ''}must be an object of action names to "guarded" or "public".`,
    )
  }

  const standings = (raw ?? {}) as Record<string, unknown>

  for (const [name, standing] of Object.entries(standings)) {
    if (standing !== 'guarded' && standing !== 'public') {
      throw new Error(
        `[rsc-kit] ${where}: ${name} is ${JSON.stringify(standing)}; a standing is "guarded" or "public".`,
      )
    }
  }

  const missing = targets.filter((name) => standings[name] === undefined)

  if (missing.length > 0) {
    throw new Error(
      `[rsc-kit] ${where} has no standing for ${missing.join(', ')}. Every backend action is guarded - a check ` +
        'runs before it - or public, said where it is written. ' +
        (source === 'manifest'
          ? 'Update rsc-kit/laravel or rsc-kit/go and run its manifest command; an action that is neither is refused there.'
          : 'Give each of hostActions\' targets one in hostStandings: "guarded" or "public".'),
    )
  }

  return standings as Record<string, HostStanding>
}

function fileHostManifest(root: string): {
  actions: HostActions
  functions: string[] | null
  types: Record<string, HostSignature>
  defs: Record<string, JsonSchema>
  validates: string[]
  schemas: Record<string, HostFormSchema>
  sources: Record<string, HostSource>
  calls: string[] | null
  standings: Record<string, HostStanding>
} {
  const path = join(root, HOST_FILE)

  if (!existsSync(path)) {
    if (existsSync(join(root, 'rsc-host-actions.json'))) {
      throw new Error(
        '[rsc-kit] rsc-host-actions.json is the old manifest. The backend now writes ' +
          HOST_FILE +
          ' - { actions, functions } - so update the adapter and run its manifest command.',
      )
    }

    return {
      actions: {},
      functions: null,
      types: {},
      defs: {},
      validates: [],
      schemas: {},
      sources: {},
      calls: null,
      standings: {},
    }
  }

  let parsed: {
    actions?: unknown
    functions?: unknown
    types?: unknown
    defs?: unknown
    validates?: unknown
    schemas?: unknown
    sources?: unknown
    calls?: unknown
    standings?: unknown
  }

  try {
    parsed = JSON.parse(readFileSync(path, 'utf-8')) as typeof parsed
  } catch (error) {
    throw new Error(`[rsc-kit] Could not read ${HOST_FILE}: ${(error as Error).message}`)
  }

  // An empty list is an empty map: PHP's json_encode writes an empty array
  // as [] whatever it was declared as.
  const actions = checkHostActions(
    Array.isArray(parsed?.actions) && parsed.actions.length === 0 ? {} : (parsed?.actions ?? {}),
    HOST_FILE,
  )

  const standings = hostStandings(actions, parsed?.standings)

  const functions = parsed?.functions

  if (functions !== undefined && (!Array.isArray(functions) || functions.some((n) => typeof n !== 'string'))) {
    throw new Error(`[rsc-kit] ${HOST_FILE}: "functions" must be an array of names.`)
  }

  const validates = parsed?.validates

  if (validates !== undefined && (!Array.isArray(validates) || validates.some((n) => typeof n !== 'string'))) {
    throw new Error(`[rsc-kit] ${HOST_FILE}: "validates" must be an array of function names.`)
  }

  const calls = parsed?.calls

  if (
    calls !== undefined &&
    (!Array.isArray(calls) || calls.length === 0 || calls.some((a) => typeof a !== 'string'))
  ) {
    throw new Error(
      `[rsc-kit] ${HOST_FILE}: "calls" must be the arguments that make the manifest command answer calls.`,
    )
  }

  return {
    calls: (calls as string[] | undefined) ?? null,
    standings,
    types: isMap(parsed?.types) ? (parsed.types as Record<string, HostSignature>) : {},
    defs: isMap(parsed?.defs) ? (parsed.defs as Record<string, JsonSchema>) : {},
    actions,
    // The reserved guard call is the engine's to make, not the app's.
    functions: functions ? (functions as string[]).filter((n) => !n.startsWith('__rsc.')).sort() : null,
    validates: (validates as string[] | undefined) ?? [],
    schemas: checkHostSchemas(parsed?.schemas, (functions as string[] | undefined) ?? null),
    // Only what a position can be read from. The editor's, and nothing the
    // app does: a malformed one is a name with nowhere to go, not a failure.
    sources: Object.fromEntries(
      Object.entries(isMap(parsed?.sources) ? parsed.sources : {}).filter(
        ([, at]) =>
          isMap(at) &&
          typeof at.file === 'string' &&
          at.file !== '' &&
          Number.isInteger(at.line) &&
          (at.line as number) > 0,
      ),
    ) as unknown as Record<string, HostSource>,
  }
}

/**
 * rscKit({ headers }), in the case the contract spells each name. Refused at
 * build, never trimmed at runtime: a header that was asked for and quietly not
 * sent is a security header missing from every page.
 */
export function normalisePageHeaders(raw: Record<string, string> | undefined): Record<string, string> {
  if (raw === undefined) return {}
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error("[rsc-kit] headers: an object of header names to values, as in { 'X-Frame-Options': 'DENY' }.")

  const known = new Map(EDGE_HEADERS.map((name) => [name.toLowerCase(), name]))
  // The renderer's own: an asset is immutable, a guarded page no-store, and
  // the Link header is the document's early hints. One value for every
  // response would be wrong for most of them.
  const owned = new Set(['cache-control', 'link'])
  const headers: Record<string, string> = {}

  for (const [name, value] of Object.entries(raw)) {
    if (owned.has(name.toLowerCase()))
      throw new Error(
        `[rsc-kit] headers: ${name} is the renderer's to set per response. Set it in a middleware if a page needs its own.`,
      )

    const canonical = known.get(name.toLowerCase())

    if (!canonical)
      throw new Error(
        `[rsc-kit] headers: ${JSON.stringify(name)} is not one an edge may send with a cached page (${EDGE_HEADERS.join(', ')}). Set it in a middleware instead, which runs per request.`,
      )

    if (typeof value !== 'string' || value.trim() === '' || /[\r\n]/.test(value))
      throw new Error(`[rsc-kit] headers: ${canonical} needs a value on one line, not ${JSON.stringify(value)}.`)

    if (canonical in headers) throw new Error(`[rsc-kit] headers: ${canonical} is named twice.`)

    headers[canonical] = value.trim()
  }

  return headers
}

/**
 * The prefixes a backend owns, as the matcher reads them: `/auth`, no trailing
 * slash. Refused rather than corrected where a mistake would silently send the
 * whole app, or its own endpoints, to the backend.
 */
export function normaliseBackendPaths(
  paths: readonly string[] | undefined,
  hostCallPath: string = DEFAULT_HOST_CALL_PATH,
): string[] {
  const out: string[] = []

  for (const raw of paths ?? []) {
    const given = typeof raw === 'string' ? raw.trim() : ''

    if (!given.startsWith('/')) {
      throw new Error(
        `[rsc-kit] backendPaths: ${JSON.stringify(raw)} is not a path. Each starts with a slash, as in '/auth'.`,
      )
    }

    // After the slash check, so "/" is the root and not "not a path".
    const path = given.replace(/\/+$/, '')

    if (path === '') {
      throw new Error(
        "[rsc-kit] backendPaths: '/' is every url, and nothing would be left for this app. Name the prefixes the backend owns.",
      )
    }

    if (path === '/_rsc' || path.startsWith('/_rsc/')) {
      throw new Error(
        `[rsc-kit] backendPaths: ${JSON.stringify(raw)} is this package's own endpoint, which the renderer answers.`,
      )
    }

    // A proxy routes these prefixes to the backend from outside, and the
    // host-call endpoint is for the renderer alone: named here, a proxy
    // reading the list would open it to every browser.
    if (hostCallPath === path || hostCallPath.startsWith(path + '/')) {
      throw new Error(
        `[rsc-kit] backendPaths: ${JSON.stringify(raw)} is the host-call endpoint (${hostCallPath}), which only the renderer calls. A proxy reading backendPaths would open it to browsers.`,
      )
    }

    if (/[?#*]/.test(path)) {
      throw new Error(
        `[rsc-kit] backendPaths: ${JSON.stringify(raw)} is a prefix, not a pattern: no query, fragment or wildcard.`,
      )
    }

    // A whole segment in brackets is any one segment: '/login/[provider]' is
    // /login/google and what is under it. Not the first one - '/[team]' would
    // be every url - and not a catch-all, which a prefix already is.
    const parts = path.slice(1).split('/')

    if (parts.some((part) => /[[\]]/.test(part) && !/^\[[A-Za-z_]\w*\]$/.test(part))) {
      throw new Error(
        `[rsc-kit] backendPaths: ${JSON.stringify(raw)} has a bracket that is not a whole segment. A dynamic segment is '[name]', as in '/login/[provider]'; a prefix already covers everything under it, so there is no '[...rest]'.`,
      )
    }

    if (parts[0].startsWith('[')) {
      throw new Error(
        `[rsc-kit] backendPaths: ${JSON.stringify(raw)} starts with a dynamic segment, which is every url of that depth and leaves none for this app. Start with a fixed segment, as in '/login/[provider]'.`,
      )
    }

    if (!out.includes(path)) out.push(path)
  }

  return out
}

/**
 * The prefixes a backend owns, as the route patterns the browser already reads
 * for a route.ts: the prefix, and everything under it.
 *
 * The router never fetches these as pages. A backend url that answers a
 * payload request with a redirect to another site - an OAuth start - is a hop
 * a fetch cannot make, so the navigation threw and the visitor stayed where
 * they were. Listed with the route.ts patterns it is a document load, with no
 * prefetch, wherever the router meets one: a click, a redirect, a hover.
 */
export function backendPatterns(paths: readonly string[]): string[] {
  return paths.flatMap((path) => [path, `${path}/[...rest]`])
}

/**
 * The ones that are plain prefixes, which is what a proxy in front reads from
 * routes.json and the build report: "a path equal to one or under it". One
 * with a dynamic segment is left out of that list rather than changing what
 * the list means - the proxy hands the url on like any other, and the
 * renderer, which reads them all, forwards it.
 */
export function backendPrefixes(paths: readonly string[]): string[] {
  return paths.filter((path) => !path.includes('['))
}

/**
 * A backend path as a TypeScript type: a string literal, or with a dynamic
 * segment a template literal type, `/login/${string}`. The text between is
 * escaped for the template - a backtick, a backslash or a `${` in a path was
 * written as it was and ended the type early, so routes.d.ts did not parse.
 */
export function backendPathType(path: string): string {
  if (!path.includes('[')) return JSON.stringify(path)

  return (
    '`' +
    path
      .split(/\[[^\]]+\]/)
      .map((text) => text.replace(/[`\\]|\$(?=\{)/g, '\\$&'))
      .join('${string}') +
    '`'
  )
}

/** A backend path as the source of a RegExp: the prefix, at a segment boundary. */
export function backendPathSource(path: string): string {
  return (
    '^/' +
    path
      .slice(1)
      .split('/')
      .map((part) => (part.startsWith('[') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .join('/') +
    '(?:/|$)'
  )
}

/**
 * A page a dynamic backend path would take.
 *
 * A named prefix wins over every page, without asking one - that is what it
 * is for, and why it costs a request nothing. With a dynamic segment the
 * prefix can cover a page nobody meant it to: '/login/[provider]' is
 * /login/forgot too. Said once, where the app starts, rather than checked on
 * every request: the page would simply never render.
 */
/** rscKit({ subdomains }), checked: labels a host can have, without a slash, once each. */
export function normaliseSubdomains(labels: unknown): string[] {
  if (labels === undefined) return []
  if (!Array.isArray(labels)) throw new Error("[rsc-kit] subdomains: an array of directory names, as in ['merchant'].")

  const out: string[] = []

  for (const label of labels) {
    const name = typeof label === 'string' ? label.replace(/^\/+|\/+$/g, '') : ''

    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name)) {
      throw new Error(
        `[rsc-kit] subdomains: ${JSON.stringify(label)} is not a subdomain label. ` +
          "Name a top-level directory of app/ the way its host spells it: lower-case letters, digits and hyphens, as in 'merchant'.",
      )
    }

    if (name === 'www') throw new Error("[rsc-kit] subdomains: 'www' is the site's own host, never a subdomain of it.")
    if (!out.includes(name)) out.push(name)
  }

  return out
}

/**
 * Why rscKit({ subdomains }) cannot be honoured, or null: a subdomain needs a
 * site to be a subdomain of, and a directory to serve. Without either it
 * would redirect visitors to a host that answers nothing.
 */
export function subdomainProblem(
  routes: { component: string; segments: RouteSegment[] }[],
  labels: readonly string[],
  hasSiteHost: boolean,
): string | null {
  if (labels.length === 0) return null

  if (!hasSiteHost) {
    return (
      "[rsc-kit] subdomains: a subdomain is one of the site's host, and the build does not know it. " +
      'Pass it as rscKit({ hosts: [new URL(env.APP_URL).host] }).'
    )
  }

  for (const label of labels) {
    const served = routes.some((route) => {
      const first = route.segments.find((segment) => segment.type !== 'host')

      return first?.type === 'static' && first.value === label
    })

    if (!served) {
      return `[rsc-kit] subdomains: ${JSON.stringify(label)} has no page - add app/${label}/page.tsx, or a page under app/${label}/.`
    }
  }

  return null
}

/**
 * A backend path under a folder served on its own subdomain: a proxy forwards
 * by the path visitors send, and on merchant.example.com that is /auth, never
 * /merchant/auth - the prefix would match nothing.
 */
export function backendPathOnSubdomain(paths: readonly string[], labels: readonly string[]): string | null {
  for (const path of paths) {
    const first = path.slice(1).split('/')[0]

    if (labels.includes(first)) {
      return (
        `[rsc-kit] backendPaths: ${JSON.stringify(path)} is under app/${first}/, which subdomains serves on ${first}.<site>, ` +
        `where its visitors send ${JSON.stringify(path.slice(first.length + 1) || '/')}. Name the backend's urls as visitors send them.`
      )
    }
  }

  return null
}

/**
 * A page a backend path would take - a plain prefix or one with a bracketed
 * segment. The path goes to the backend before any page is asked, so that
 * page would never render. A dynamic page the prefix only shares urls with,
 * [team]/[app] under /auth, is not taken: that is what backendPaths is for.
 */
export function pageUnderBackendPath(
  routes: { component: string; segments: RouteSegment[] }[],
  paths: readonly string[],
): string | null {
  for (const path of paths) {
    const parts = path.slice(1).split('/')

    for (const route of routes) {
      const segments = route.segments.filter((segment) => segment.type !== 'host')

      if (segments.length < parts.length) continue

      const covered = parts.every((part, i) =>
        part.startsWith('[') ? true : segments[i].type === 'static' && segments[i].value === part,
      )

      if (covered) {
        return (
          `[rsc-kit] backendPaths: ${JSON.stringify(path)} takes ${patternOf(segments)} (${route.component}), which would never render: ` +
          'a backend path is sent to the backend before any page is asked. ' +
          "Name the backend's urls one by one, or give them a prefix of their own, as in '/auth/[provider]'."
        )
      }
    }
  }

  return null
}

/**
 * Options a host driving the build from outside once passed, and what an app
 * still passing one does now. Refused by name in resolvePaths.
 */
const REMOVED_OPTIONS: Record<string, string> = {
  interceptManifestFile: 'remove it. Intercepted routes are found by the build, from the (.) folders under app/.',
  routeConfig:
    'remove it. A page that needs the request says so with `await connection()`, and a guard is a middleware.ts beside the page.',
  packageAlias:
    "remove it and install @rsc-kit/core, which resolves by its own name. For another name, use Vite's resolve.alias.",
  devOrigin:
    "remove it. A backend in front of `vite dev` proxies the page and Vite's own urls alike (hotFile tells it where).",
  staticPayloads:
    "remove it. output: 'export' writes each page's payload as index.rsc and builds the client to ask for it.",
}

function resolvePaths(options: RscKitOptions): void {
  projectRoot = resolve(options.projectRoot || process.env.RSC_PROJECT_ROOT || process.cwd())
  sourceDir = resolve(options.sourceDir || join(projectRoot, 'src'))
  outDir = resolve(
    // .rsc-kit/: the one folder rsc-kit generates into - the types beside
    // the route table, the build report and the server entries - rather
    // than a second one beside it.
    options.outDir || process.env.RSC_OUT_DIR || join(projectRoot, '.rsc-kit'),
  )
  appDir = join(sourceDir, 'app')

  // Generated entries live under the (in-project) out dir so module resolution
  // can walk up to the project's node_modules (@vitejs/plugin-rsc, react, ...).
  genDir = join(outDir, '.gen')

  // Not a migration guard — those are not worth carrying in a pre-release.
  // This is the silent-failure guard the rest of this file is written to be.
  //
  // Nitro publishes the assets and serves them from its own root. A prefix set
  // here would be emitted into the markup and answered by nobody: every asset
  // 404s while every page still renders, so the app arrives unstyled, never
  // hydrates, and logs nothing anywhere. Vite does not typecheck a config, so
  // removing the option from the type is not enough to stop it.
  //
  // There is deliberately no check for `nitro`. It is gone from the type, and
  // a config still passing `nitro: true` is asking for exactly what it gets.
  const removed = ['assetsDir', 'assetsUrl'].filter((key) => (options as Record<string, unknown>)[key] !== undefined)

  if (removed.length > 0) {
    throw new Error(
      `[rsc-kit] ${removed.join(' and ')} ${removed.length === 1 ? 'is' : 'are'} no longer an option.\n\n` +
        'Nitro publishes the browser assets to .output/public and serves them from its own\n' +
        'root, so there is no prefix to set. That directory is the deployment — point nginx\n' +
        'or a CDN at it if something other than the app should serve them.',
    )
  }

  // The same guard for what a host driving the build from outside used to
  // pass. Each was read quietly or not at all, so a config still passing one
  // would build as if it had not - a page that was held back for its route
  // config is stored, an import by an alias resolves to nothing - and Vite
  // does not typecheck a config. Each names what to do instead.
  const gone = Object.keys(REMOVED_OPTIONS).filter((key) => (options as Record<string, unknown>)[key] !== undefined)

  if (gone.length > 0) {
    throw new Error(
      `[rsc-kit] ${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} no longer an option of rscKit().\n\n` +
        gone.map((key) => `  ${key}: ${REMOVED_OPTIONS[key]}`).join('\n'),
    )
  }

  // Vite's own default. Nitro overrides it with .output/public, which is why
  // there is nothing here to configure.
  publicAssetsDir = resolve(join(projectRoot, 'dist/client'))
  typesDir = join(projectRoot, '.rsc-kit')
  hotFile = options.hotFile || process.env.RSC_HOT_FILE || ''
  hostCallOptions = options.hostCall
  packageDir = resolve(options.packageDir || process.env.RSC_PACKAGE_DIR || thisDir())
  subdomains = normaliseSubdomains(options.subdomains)
  backendPaths = normaliseBackendPaths(options.backendPaths, hostCallPath(process.env, options.hostCall?.path))
  hostGlobal = options.hostGlobal || process.env.RSC_HOST_GLOBAL || 'rpc'
  output = options.output || process.env.RSC_OUTPUT || 'server'
  exportPath = options.exportPath || 'dist'
  // An export decides this for itself: the client has to ask for payloads by
  // url because there is no server to read a header, and the name it asks for
  // is the one the export writes.
  staticPayloads = output === 'export' ? 'index.rsc' : ''

  // A host driving the build out of process cannot pass an option, and may
  // prerender itself afterwards with paths only it knows.
  // No public switch. A page that must not be frozen says so with
  // `await connection()`, and the build names every page that could not be
  // rendered - the same model Next has with cache components, where the
  // only opt-out is per page. RSC_PRERENDER=0 remains, internal: watch mode
  // sets it, and so does a host that drives the build out of process and
  // prerenders itself afterwards with paths only it knows.
  prerenderAfterBuild = process.env.RSC_PRERENDER !== '0'
  offline = options.offline === true
  typecheck = options.typecheck !== false
  hostsOption = options.hosts ?? []
  barrelImports = options.barrelImports !== false
  identify = options.identify !== false
  devOverlay = options.devOverlay !== false
  pageHeaders = normalisePageHeaders(options.headers)
  contentSecurityPolicy = normaliseContentSecurityPolicy(options.contentSecurityPolicy)

  if (contentSecurityPolicy && Object.keys(pageHeaders).some((name) => name.startsWith('Content-Security-Policy')))
    throw new Error(
      "[rsc-kit] contentSecurityPolicy and a Content-Security-Policy in headers are the same header twice. Keep contentSecurityPolicy: it adds what each page's inline code needs, which a fixed header cannot.",
    )
  openapi = options.openapi
    ? (() => {
        const { path, ...document } = typeof options.openapi === 'object' ? options.openapi : {}

        return { path: path || '/openapi.json', document }
      })()
    : null
  inlineStylesheets = options.inlineStylesheets ?? 'auto'
  maxActionBody = options.maxActionBody
  trustedOrigins = options.trustedOrigins
  // One place, and it is the file. A plugin option as well would be the same
  // thing sayable in two places, which is the problem the file was moved to
  // solve rather than a convenience to keep beside it.
  webManifestOptions = declaredManifest(join(sourceDir, 'app'))
  foundAssets = appAssets(join(sourceDir, 'app'))

  // An app that put icons where they could be found has already listed them.
  // Writing them again in the manifest is the same set in two places, and the
  // one that goes stale is the one nobody looks at.
  if (webManifestOptions && !webManifestOptions.icons?.length && foundAssets.icons.length) {
    webManifestOptions = {
      ...webManifestOptions,
      icons: foundAssets.icons.map((icon) => icon.href),
    }
  }

  // Screenshots the same way: found by name, their size and form factor read
  // from it when the manifest is written.
  if (webManifestOptions && !webManifestOptions.screenshots?.length && foundAssets.screenshots.length) {
    webManifestOptions = {
      ...webManifestOptions,
      screenshots: foundAssets.screenshots.map((shot) => shot.href),
    }
  }
  loadHostManifest(options, true)
}

/**
 * rsc-host.json as this process last read it, null when there was none. The
 * dev server restarts for a new manifest, not for a write: the backend's
 * manifest command rewrites the file on every dev start, so a second process
 * starting beside this one - `artisan dev` and a terminal - rewrote it with
 * the same bytes and restarted this server for nothing.
 */
let hostFileText: string | null = null

function hostFileOnDisk(): string | null {
  try {
    return readFileSync(join(projectRoot, HOST_FILE), 'utf-8')
  } catch {
    return null
  }
}

function loadHostManifest(options: RscKitOptions, before = false): void {
  hostFileText = hostFileOnDisk()

  let manifest: ReturnType<typeof fileHostManifest>

  try {
    manifest = fileHostManifest(projectRoot)
  } catch (error) {
    // Read as the plugin is made, before the backend's command has run: a
    // file it is about to write over - the old shape, from before an
    // upgrade - is not yet the backend's answer. The command's is, and is
    // checked when it lands.
    if (!before || !options.hostManifest) throw error

    manifest = {
      actions: {},
      functions: null,
      types: {},
      defs: {},
      validates: [],
      schemas: {},
      sources: {},
      calls: null,
      standings: {},
    }
  }

  hostActions = options.hostActions
    ? checkHostActions(options.hostActions, 'rscKit({ hostActions })')
    : manifest.actions
  hostActionStandings = {
    ...manifest.standings,
    ...hostStandings(options.hostActions ? hostActions : {}, options.hostStandings ?? {}, 'option'),
  }
  hostFunctions = manifest.functions
  hostTypes = manifest.types
  hostDefs = manifest.defs
  hostValidates = manifest.validates
  hostSchemas = manifest.schemas
  hostSources = manifest.sources
  hostCallsCommand = buildCallsCommand(options.hostManifest, manifest.calls)
}

/** @internal What answers rpc() during a build, or null when nothing does. */
export function buildCallsCommand(
  spec: RscKitOptions['hostManifest'],
  declared: string[] | null,
): typeof hostCallsCommand {
  if (!spec || spec.calls === false) return null

  const command = spec.calls ?? (declared ? [...spec.command, ...declared] : null)

  return command?.length ? { command, cwd: spec.cwd ? resolve(projectRoot, spec.cwd) : projectRoot } : null
}

/** Run the backend's manifest command, once per process; see the option. */
function runHostManifest(options: RscKitOptions, isBuild: boolean, again = false): void {
  const spec = options.hostManifest

  if (!spec) return

  const ran = projectRoot + '\0' + spec.command.join('\0')

  if (hostManifestRan.has(ran) && !again) return

  hostManifestRan.add(ran)

  const [command, ...args] = spec.command

  if (!command) throw new Error('[rsc-kit] hostManifest.command is empty.')

  const run = spawnSync(command, args, {
    cwd: spec.cwd ? resolve(projectRoot, spec.cwd) : projectRoot,
    stdio: ['ignore', 'inherit', 'pipe'],
    encoding: 'utf-8',
  })

  if (run.status === 0) {
    loadHostManifest(options)

    return
  }

  const message =
    `the backend's manifest command failed (${spec.command.join(' ')}):\n` +
    (run.error?.message ?? run.stderr ?? '').trim()

  // A build from a stale manifest ships stubs for functions the backend no
  // longer has; dev carries on with the one on disk, and says so.
  if (isBuild) throw new Error(`[rsc-kit] ${message}`)

  log(`${message}\n  Using the ${HOST_FILE} already on disk.`)
}

interface Component {
  name: string // route-relative key, e.g. "app/page", "app/layout"
  absPath: string
  alias: string // safe JS identifier for the generated import
}

function log(...args: unknown[]): void {
  console.error('[rsc-kit]', ...args)
}

/**
 * A generated file, written only when what it says has changed.
 *
 * Every Vite start writes these - a dev server, and a build run beside one
 * in the same project. Rewritten unchanged, the running dev server saw its
 * own entries change under it and reloaded mid-render: aborted renders, and
 * React warning about two renderers sharing a context. An agent that builds
 * to check its work did it every time.
 */
function writeGenerated(path: string, content: string): void {
  try {
    if (readFileSync(path, 'utf-8') === content) return
  } catch {
    // Not there yet.
  }

  writeFileSync(path, content)
}

// ── The route manifest ───────────────────────────────────────────────────────

/**
 * What the plugin knows about the route tree, written out for a host to read.
 *
 * The plugin already walks app/ to generate the entries, and every host has to
 * know the same things — which url a component answers, what layouts wrap it,
 * which slots and sections belong to it. Laravel scans the tree a second time
 * to work that out; a JS host would have to write a third. This is the one
 * answer, emitted where both can read it.
 *
 * Urls are expressed as segments rather than as a pattern string, because the
 * pattern is the host's dialect: Laravel writes {slug}, Hono writes :slug, and
 * neither is the plugin's business.
 */

/** The names a top-level parameter directory can have to bind the host rather than a path segment. */
const HOST_SEGMENTS = new Set(['domain', 'host'])

/** `[...path]` → catchAll, `[id]` → param, `[domain]` at the top → host, `(group)` → nothing at all. */
export function urlSegments(componentName: string): RouteSegment[] {
  const parts = componentName.split('/').slice(1, -1)
  const segments: RouteSegment[] = []

  for (const part of parts) {
    // A route group organises files without appearing in the url.
    if (part.startsWith('(') && part.endsWith(')')) continue
    // A slot directory is not part of its page's url either.
    if (part.startsWith('@')) continue

    if (part.startsWith('[...') && part.endsWith(']')) {
      segments.push({ type: 'catchAll', value: part.slice(4, -1) })
      continue
    }

    if (part.startsWith('[') && part.endsWith(']')) {
      const value = part.slice(1, -1)

      // At the top of app/ - the first segment the url has - a [domain] or a
      // [host] is the host's: bound from acme.example.com, never from
      // example.com/acme. Any other name there is a path parameter, as it is
      // in Next: a port's app/[collection]/page.tsx was read as a tenant tree
      // and every collection url answered 404.
      segments.push({
        type: segments.length === 0 && HOST_SEGMENTS.has(value) ? 'host' : 'param',
        value,
      })
      continue
    }

    // An interception marker says which url this replaces, not what it is
    // called: (.)photo intercepts the sibling /photo. Left in place the
    // manifest would claim a route at /(.)photo, which nothing can navigate to.
    // And it says where that url starts: (..) one segment up from here, once
    // for each time it is written, and (...) at the root. Every parent was
    // kept, so feed/@modal/(..)photo intercepted /feed/photo - a url the
    // app does not have - and never /photo.
    const markers = /^(?:\(\.{1,3}\))+/.exec(part)?.[0] ?? ''

    if (markers.includes('(...)')) segments.length = 0
    else segments.splice(Math.max(0, segments.length - (markers.match(/\(\.\.\)/g)?.length ?? 0)))

    segments.push({ type: 'static', value: part.slice(markers.length) })
  }

  return segments
}

/** Whether a component sits under an interception marker: (.) (..) (...) */
function isIntercept(componentName: string): boolean {
  return componentName.split('/').some((part) => /^\(\.{1,3}\)/.test(part))
}

/** The slot directory a component lives under, if any. */
function slotOf(componentName: string): string | null {
  const part = componentName.split('/').find((p) => p.startsWith('@'))

  return part ? part.slice(1) : null
}

/**
 * Everything the plugin discovered, as a host needs it.
 *
 * Ancestry is by path prefix: a layout at app/docs applies to everything under
 * app/docs, which is the same rule the composition uses.
 */
function routeManifest(): RouteManifest {
  const names = [...components.keys()]
  const dirOf = (name: string) => name.split('/').slice(0, -1).join('/')

  // By path, not by string: 'app/slow3' begins with 'app/slow' as text and is
  // not inside it, which would hand /slow3 the loading state of /slow.
  const isUnder = (dir: string, ancestor: string) => dir === ancestor || dir.startsWith(ancestor + '/')

  const ancestors = (name: string, base: string) =>
    names
      .filter((n) => n.endsWith('/' + base) && !isIntercept(n) && isUnder(dirOf(name), dirOf(n)))
      .sort((a, b) => a.length - b.length)

  /**
   * The sections a page can refresh by name: those beside it, then those beside
   * each of its layouts, nearest first.
   *
   * A layout stays mounted across the pages under it, which makes it where the
   * part of a screen that must not blink between them belongs - and a section is
   * how that part stays current. A page could not reach one: a section beside a
   * layout was in no page's list, so a refresh from a tab below it was refused.
   *
   * Nearest first because the server takes the first section of a name, so a
   * page's own `stats` shadows a layout's. The two are one region on screen,
   * which is why a name has to be unique along the chain, as it already was
   * within a page.
   */
  const sectionsOf = (name: string, layouts: string[]) =>
    [...new Set([dirOf(name), ...layouts.map(dirOf).reverse()])].flatMap((dir) =>
      names.filter((n) => SECTION_FILE.test(n + '.tsx') && dirOf(n) === dir),
    )

  /**
   * Host middleware named by a route.ts beside or above a page.
   *
   *     // app/admin/route.ts
   *     export const middleware = ['auth', 'can:update,post']
   *
   * Read statically rather than imported, for the same reason
   * generateStaticParams is detected by reading the source: this runs while the
   * manifest is being built, before there is a bundle to execute.
   *
   * The names mean nothing here. They are the host's vocabulary — Laravel
   * middleware aliases, a Go router's names — and the engine only carries them
   * to whoever knows what they mean.
   */
  const middlewareIn = (absDir: string): string[] => {
    // middleware.ts first: it is the file named for what this is. A guard
    // the engine runs is its default export; the names a host runs are its
    // `middleware` export, and a file may carry either or both. route.ts is
    // read too, for the apps written before middleware.ts could.
    for (const file of ['middleware.ts', 'middleware.tsx', 'route.ts', 'route.tsx']) {
      const path = join(absDir, file)

      if (!existsSync(path)) continue

      const match = readFileSync(path, 'utf-8').match(/export\s+const\s+middleware\s*(?::[^=]+)?=\s*\[([^\]]*)\]/)

      if (!match) continue

      // Each quoted literal, rather than splitting the list on commas: a
      // middleware name carries its arguments after a colon and those are
      // comma-separated too, so splitting turns 'throttle:60,1' into a
      // throttle of 60 and a middleware called 1.
      return [...match[1].matchAll(/['"`]([^'"`]*)['"`]/g)].map((quoted) => quoted[1].trim()).filter(Boolean)
    }

    return []
  }

  /**
   * Every host middleware above and on a page, outermost first.
   *
   * Order is the whole of it: an outer guard has to run before an inner one, or
   * a check deciding whether the inner check is even reachable runs second.
   * Duplicates are dropped, so a name repeated down the tree runs once, at the
   * outermost point it was asked for.
   */
  const hostMiddleware = (dir: string): string[] => {
    const parts = dir.split('/').filter(Boolean)
    const found: string[] = []

    for (let depth = 0; depth <= parts.length; depth++) {
      for (const name of middlewareIn(join(sourceDir, ...parts.slice(0, depth)))) {
        if (!found.includes(name)) found.push(name)
      }
    }

    return found
  }

  const routes: ManifestRoute[] = []
  const intercepts: ManifestIntercept[] = []

  for (const name of names) {
    if (name.endsWith('/page') && isIntercept(name)) {
      const slot = slotOf(name)

      if (slot) {
        const marker =
          name
            .split('/')
            .find((p) => /^\(\.{1,3}\)/.test(p))
            ?.match(/^\(\.{1,3}\)/)?.[0] ?? '(.)'

        intercepts.push({
          component: name,
          slot,
          segments: urlSegments(name),
          marker,
        })
      }

      continue
    }

    if (!name.endsWith('/page') || slotOf(name)) continue

    const slots: Record<string, string> = {}

    for (const candidate of names) {
      const slot = slotOf(candidate)
      // A slot belongs to the layout in the directory that declares it, so it
      // applies to a page only if that directory is on the page's path.
      if (!slot || isIntercept(candidate) || !candidate.endsWith('/default')) continue
      if (isUnder(dirOf(name), candidate.split('/@')[0])) slots[slot] = candidate
    }

    const layouts = ancestors(name, 'layout')

    routes.push({
      component: name,
      segments: urlSegments(name),
      layouts,
      loadings: ancestors(name, 'loading').map((n) => n),
      errors: ancestors(name, 'error'),
      notFounds: ancestors(name, 'not-found'),
      middleware: ancestors(name, 'middleware').map((n) => n),
      slots,
      sections: sectionsOf(name, layouts),
      hostMiddleware: hostMiddleware(dirOf(name)),
      staticParams: listsItsUrls(name, layouts, (n) => components.get(n)!.absPath),
      ...revalidateOf([...layouts, name].map((n) => components.get(n)!.absPath)),
      ...prerenderOf([...layouts, name].map((n) => components.get(n)!.absPath)),
      ...declaredName(components.get(name)!.absPath),
    })
  }

  const ownApis = [...apiRoutes.values()]
    .filter((api) => !api.generated)
    .map((api) => ({ name: api.name, segments: urlSegments(api.name) }))
  const clash =
    samePageUrl(routes) ??
    sameApiUrl(routes, ownApis) ??
    unroutableSegment([
      ...routes.map((route) => ({ file: route.component, segments: route.segments })),
      ...ownApis.map((api) => ({ file: api.name, segments: api.segments })),
      ...intercepts.map((entry) => ({ file: entry.component, segments: entry.segments })),
    ]) ??
    sameRouteName([
      ...routes.map((route) => ({ file: route.component, routeName: route.routeName })),
      ...[...apiRoutes.values()].map((api) => ({ file: api.name, routeName: api.routeName })),
    ]) ??
    pageUnderBackendPath(routes, backendPaths) ??
    subdomainProblem(routes, subdomains, siteHosts.length > 0) ??
    backendPathOnSubdomain(backendPaths, subdomains)

  if (clash) throw new Error(clash)

  // What the build decided, for a host that has to act on it afterwards —
  // writing the site out, and knowing which filename the client will ask for.
  return {
    version: 1,
    build: {
      output,
      exportPath,
      payloadName: staticPayloads,
      hosts: siteHosts,
      identify,
      refreshOn: usesRefreshOn() || undefined,
      headers: Object.keys(pageHeaders).length ? pageHeaders : undefined,
      contentSecurityPolicy: devPolicy(),
      // Always written, [] when none: a reader can tell "none" from a build
      // too old to say. Prefixes only - see backendPrefixes.
      backendPaths: backendPrefixes(backendPaths),
      subdomains: subdomains.length ? subdomains : undefined,
    },
    routes,
    intercepts,
    apis: [...apiRoutes.values()].map(({ name, methods, generated, absPath, crossOrigin, routeName }) => ({
      name,
      segments: urlSegments(name),
      methods,
      // The OpenAPI document is synthesised from nothing on disk.
      source: generated
        ? generated.file
          ? relative(sourceDir, generated.file).replace(/\\/g, '/')
          : undefined
        : relative(sourceDir, absPath).replace(/\\/g, '/'),
      // A synthesised robots.txt or sitemap.xml runs no guard: it exists to be
      // read by anyone, and a guard on the root would 401 the crawler.
      middleware: generated ? [] : ancestors(name, 'middleware'),
      // And the host's, for the same reason: `export const middleware =
      // ['auth']` on a directory guards the route.ts files in it, or adding
      // an endpoint under a guarded path opened a hole in it.
      hostMiddleware: generated ? [] : hostMiddleware(dirOf(name)),
      ...(crossOrigin ? { crossOrigin } : {}),
      ...(routeName ? { routeName } : {}),
    })),
  }
}

/**
 * Say so when the typechecker cannot see the declarations just written.
 *
 * Moving them out of the source directory buys a tidy `src/` and costs this:
 * `include` used to cover them by accident, and now it has to name `.rsc-kit`.
 * A project that does not is not broken in any way it can notice — every file
 * is written, every build passes, and `Link` quietly takes `string` again
 * instead of the route union, so a link to a page that does not exist compiles
 * and 404s in the browser.
 *
 * A guess, deliberately, and only ever a warning: `include` is one of several
 * ways a tsconfig can reach a file, `extends` can supply it, and a project
 * with no tsconfig at all is not doing this checking anyway. Wrong here costs
 * a line of output; silent costs the types.
 */
function warnIfTypesUnreachable(): void {
  const config = join(projectRoot, 'tsconfig.json')

  if (!existsSync(config)) return

  try {
    // Comments are legal in a tsconfig and JSON.parse does not take them.
    const text = readFileSync(config, 'utf-8').replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '$1')
    const include = (JSON.parse(text) as { include?: unknown }).include

    if (!Array.isArray(include)) return

    const covers = (what: string) => include.some((entry) => typeof entry === 'string' && entry.includes(what))

    if (!covers('.rsc-kit')) {
      log(
        `tsconfig.json does not include .rsc-kit, where the generated types are written.\n` +
          `  Add ".rsc-kit/**/*" to "include", or typed routes and rpc() fall back to string.`,
      )
    } else if (
      !include.some((entry) => typeof entry === 'string' && entry.includes('.rsc-kit') && !entry.endsWith('.d.ts'))
    ) {
      // `.rsc-kit/*.d.ts` reaches the declarations and not rsc-pages.ts,
      // so every page's props go unchecked and nothing says so.
      log(
        `tsconfig.json includes only the declarations in .rsc-kit, so ${PAGE_CHECKS}, which checks each page's props, is not read.\n` +
          `  Use ".rsc-kit/**/*" in "include".`,
      )
    }
  } catch {
    // An unparseable tsconfig is the project's own problem, not this one's.
  }
}

// ── What the app imports ─────────────────────────────────────────────────────

/**
 * Write the modules the app's source imports but nobody writes by hand.
 *
 * Two destinations, and the difference is whether anything imports the file.
 *
 * The stubs are imported by relative path, so they have to sit in the source
 * directory — that path is the app's, and only the build knows it.
 *
 * The declarations are not imported by anything. They are ambient, which needs
 * them inside the project and nothing more, so they go in `.rsc-kit/` at the
 * root: four generated files in `src/` sat among the app's own and had to be
 * gitignored one by one, and every one of them was noise beside the pages.
 *
 * Ambient still means the typechecker has to be told the directory exists —
 * see the warning below, because a tsconfig that does not include it turns
 * every one of these into a file nobody reads.
 *
 * Rewritten on every run. The failure they prevent is invisible at build
 * time — a stale stub calls a global that has since been renamed, and only
 * the browser ever finds out.
 */
function writeHostBindings(manifest: RouteManifest): void {
  mkdirSync(sourceDir, { recursive: true })
  mkdirSync(typesDir, { recursive: true })

  // The global is installed at runtime, so nothing in app source declares it
  // and a typecheck cannot see it. Written whether or not there are actions:
  // server components call it directly too.
  writeHostGlobalTypes()

  // The urls this build found, so a link to a page that does not exist fails
  // the typecheck instead of the browser.
  writeGenerated(join(typesDir, 'rsc-routes.d.ts'), renderRouteTypes(manifest))

  // Every page held to the props the engine hands it, so a page that types
  // its query as a parsed object with no schema behind it fails the typecheck
  // instead of reading undefined on every request. A .ts, not a .d.ts - see
  // renderPageChecks.
  writeGenerated(join(typesDir, PAGE_CHECKS), renderPageChecks(manifest))

  // The bundle the host imports is generated, so nothing declares it. Written
  // here rather than left to the app: every app needs the identical file, and
  // an app-authored one goes stale — the first version named only RscEngine,
  // which typechecks a server and fails a prerender script.
  writeGenerated(join(typesDir, 'rsc-engine.d.ts'), ENGINE_TYPES)

  warnIfTypesUnreachable()

  writeHostActions()
}

/**
 * One "use server" module per backend class, under server-actions/. A module
 * the backend no longer has is removed - kept, its stubs would go on naming
 * targets the host has stopped answering for - and so is the single module
 * the build wrote before. Only files the build wrote: anything else in the
 * folder is the app's, and is left alone or, in the way, named.
 */
function writeHostActions(): void {
  const dir = join(sourceDir, HOST_ACTIONS_DIR)
  const wanted = new Map(Object.keys(hostActions).map((module) => [join(dir, module + '.ts'), module]))
  const ours = (file: string) => readFileSync(file, 'utf-8').slice(0, 200).includes('@generated')
  const flat = join(sourceDir, 'server-actions.generated.ts')

  if (existsSync(flat) && ours(flat)) rmSync(flat)

  for (const file of tsFilesUnder(dir)) {
    if (wanted.has(file) || !ours(file)) continue

    rmSync(file)
  }

  for (const [file, module] of wanted) {
    if (existsSync(file) && !ours(file)) {
      throw new Error(
        `[rsc-kit] ${relative(projectRoot, file)} is the app's, and the backend's ${module} actions are written there. ` +
          `${HOST_ACTIONS_DIR}/ is the build's: move the file out of it.`,
      )
    }

    mkdirSync(dirname(file), { recursive: true })
    writeGenerated(file, renderHostActions(module))
  }

  // Folders a removed module leaves empty, deepest first.
  if (existsSync(dir)) {
    const folders = readdirSync(dir, { recursive: true, encoding: 'utf-8' })
      .map((f) => join(dir, f))
      .filter((f) => statSync(f).isDirectory())
      .sort((a, b) => b.length - a.length)

    for (const folder of [...folders, dir]) if (readdirSync(folder).length === 0) rmSync(folder, { recursive: true })
  }
}

/**
 * The generated engine bundle, as the type its callers expect.
 *
 * Both contracts: createRscHandler serves requests, prerender() renders at
 * build time and needs three methods the first does not have. manifest() is
 * optional on both because a host may be handed an engine without one — this
 * is the generated bundle, which always exports it, and saying so is what lets
 * exportSite() be called without a guard that could never fire.
 */
const ENGINE_TYPES = `// @generated — do not edit. Written by the RSC build.
declare module '*/dist/rsc/index.js' {
  import type { RscEngine } from '@rsc-kit/core/host'
  import type { PrerenderEngine } from '@rsc-kit/core/prerender'

  const engine: RscEngine & PrerenderEngine & Required<Pick<PrerenderEngine, 'manifest'>>

  export = engine
}
`

/**
 * Render every route once and write what can be stored.
 *
 * Imported at call time, not at the top of this file: `prerender` pulls in the
 * render pipeline, and a dev server that never prerenders should not pay for
 * loading it.
 */
/**
 * What the build classified when it classified nothing.
 *
 * With prerendering off there is no probe and no answer to report, so every
 * route is dynamic by construction rather than by measurement — printed the
 * same way so the output means the same thing either way.
 */
function reportAllDynamic(): void {
  const routes = routeManifest().routes

  for (const route of routes) {
    // The pattern rather than a url: nothing was rendered, so there are no
    // params and inventing one would name a page that may not exist.
    const path = route.segments
      .map((segment) => (segment.type === 'static' ? segment.value : `[${segment.value}]`))
      .join('/')

    console.log(`  \u0192  /${path}`)
  }

  console.log(`
  \u0192  (Dynamic)            server-rendered on demand

  ${routes.length} dynamic — prerendering is off`)
}

/**
 * The service worker, written into the client output at build time.
 *
 * Scoped to the site root because it is served from there, so it sees every
 * navigation. Three kinds of request, three answers:
 *
 * Hashed assets are immutable by construction — the name changes when the
 * bytes do — so they are answered from the cache and only fetched once ever.
 *
 * Documents and payloads go to the network first and fall back to the cache,
 * because a page whose data moved on should say so while there is a network to
 * ask. Only the fallback is what makes a reload work with none.
 *
 * A document and its payload share a url and differ by header. They do not
 * collide, because the server sends `Vary: X-RSC, ...` and the Cache API
 * honours it when a Response is stored whole and matched with its Request.
 *
 * Nothing else is touched. An action is a POST and must never be answered from
 * a cache; anything cross-origin is somebody else's to cache.
 */
export const SERVICE_WORKER = (
  version: string,
  precache: string[],
  frozen: string[] = [],
  offlineUrl: string | null = null,
  swExtra: string | null = null,
): string => `// GENERATED by rscKit() — do not edit.
const VERSION = ${JSON.stringify(version)}
const CACHE = 'rsc-kit-' + VERSION

// This worker's own cache, and only that. \`caches.match()\` searches every
// cache on the origin - the previous worker's included, until this one's
// activation sweeps it - and answered a payload request for the page with
// the previous build's payload: client references this build does not
// have, and the page reloaded to recover. A document, a payload, a page
// this worker did not cache is not served from a cache it did not fill.
const own = (key, options) => caches.open(CACHE).then((cache) => cache.match(key, options))
const PRECACHE = ${JSON.stringify(precache, null, 2)}

// The urls the build stored whole. Their answer cannot change until the next
// deploy, and a deploy changes VERSION and sweeps this cache — so for these,
// and only these, the cache is the better source and the network is the
// fallback rather than the other way round.
//
// Everything else stays network-first. A page that reads the request has a
// right answer that depends on the request, and serving yesterday's from a
// cache would be wrong in a way the visitor cannot see.
const FROZEN = new Set(${JSON.stringify(frozen)})

// The page to show when a navigation cannot be answered at all.
//
// An ordinary route at /offline, stored at build time like any other — nothing
// special about the file, only about when it is served. Null when the app has
// none, and then a navigation with nothing cached fails as it always did.
//
// Deliberately NOT the cached root. That was tried: the document IS the page
// here, so the visitor got the home page's markup under the address they asked
// for and it did not hydrate — a wrong page pretending to be the right one.
// This one is about being offline whatever url it appears under, so it is the
// only page that can honestly stand in for another.
const OFFLINE_URL = ${JSON.stringify(offlineUrl)}
${
  swExtra
    ? `
// The app's own worker code — push, notification clicks, background sync.
//
// importScripts rather than a bundled import, because this file is evaluated
// in a worker scope by the browser rather than built: whatever the app wrote is
// run as it was written, in the same global, so its listeners sit beside the
// ones below.
//
// First, so an app handler for an event this file does not handle is registered
// before anything here can call respondWith on it.
self.importScripts(${JSON.stringify(swExtra)})
`
    : ''
}

// How long one install-time fetch may take. An install is pending until every
// fetch in it settles, and a request that never answers kept the previous
// worker in charge for as long as it hung - so one that is late is treated
// like one that failed: skipped, and fetched again the first time it is used.
const INSTALL_FETCH_MS = 30000
const within = (ms, promise) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('no answer in ' + ms + ' ms')), ms))])

self.addEventListener('install', (event) => {
  // The new worker takes over rather than waiting for every tab to close.
  // Safe here because assets are content-hashed: a page already open keeps
  // asking for the names it was built with, and those are still cached under
  // their own version until this activates and sweeps.
  event.waitUntil(
    caches
      .open(CACHE)
      // The offline page is fetched rather than copied from the build output:
      // it is served by the host out of the prerendered directory, which this
      // worker cannot see. Added here so it is in the cache before it is
      // needed, which is the only moment it cannot be fetched.
      //
      // Each file on its own rather than cache.addAll, which rejects the whole
      // list for one failure - and a worker whose install rejects is never
      // installed. The worker before it then stays in charge, serving its own
      // build's pages, for every visit until one install happens to succeed:
      // a network blip, a quota, a file a deploy replaced mid-install.
      // A file that did not arrive costs a cache entry; the update still
      // lands. The browser checks /sw.js for itself, without the page's
      // javascript, so an install that cannot fail is also what rescues a
      // visitor stuck on a worker far older than this one.
      .then((cache) =>
        Promise.all(
          (OFFLINE_URL ? [...PRECACHE, OFFLINE_URL] : PRECACHE).map((url) =>
            within(INSTALL_FETCH_MS, cache.add(url)).catch((error) => {
              console.warn('[rsc-kit] offline: ' + url + ' was not precached (' + (error && error.message || error) + '); it will be cached the first time it is fetched')
            }),
          ),
        ).then(() => cache),
      )
      // And the payload each precached page boots from. A document alone is
      // markup that never hydrates: the client fetches its payload on boot,
      // and a precached / rendered offline and stayed inert because that
      // request had nothing cached to answer it.
      .then((cache) =>
        Promise.all(
          PRECACHE.filter((url) => !/\\.[a-z0-9]+$/i.test(url))
            .concat(OFFLINE_URL ? [OFFLINE_URL] : [])
            .map((url) => {
              const warm = new Request(url, { headers: { 'X-RSC': '1' } })

              return within(INSTALL_FETCH_MS, fetch(warm))
                .then((payload) => {
                  if (mayStore(payload)) return cache.put(keyFor(warm), payload)

                  // Said, not swallowed: a page whose payload cannot be kept
                  // is one that will render offline and never hydrate, and
                  // the reason - a no-store from a guard above it, usually -
                  // is only visible here.
                  console.warn('[rsc-kit] offline: the payload for ' + url + ' was not stored (' + (payload.headers.get('Cache-Control') || payload.status) + '), so it will not hydrate offline')
                })
                .catch(() => {})
            }),
        ),
      )
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => {
        const older = keys.filter((k) => k.startsWith('rsc-kit-') && k !== CACHE)

        return Promise.all(older.map((k) => caches.delete(k))).then(() => older.length > 0)
      })
      .then((swept) => self.clients.claim().then(() => swept))
      // Only when something older was swept. The first worker a visitor ever
      // gets activates too, and told them "a new version is ready" on their
      // second page - there was no previous version to be new against.
      .then((swept) => (swept ? tellTheOpenPages() : undefined)),
  )
})

// A page open right now is running the previous build's javascript, and the
// chunks it has not loaded yet were just swept. It cannot fix that by itself —
// only a reload gets the new ones — so it is told, and the app decides what to
// say about it.
//
// After the sweep rather than before, so a page acting on this immediately
// reloads into the new version rather than racing the deletion.
async function tellTheOpenPages() {
  const open = await self.clients.matchAll({ type: 'window' })

  for (const page of open) page.postMessage({ type: 'rsc-kit:updated', version: VERSION })
}

const immutable = (url) => url.pathname.startsWith('/assets/') || /-[A-Za-z0-9_-]{8,}\\.[a-z]+$/.test(url.pathname)

// The build the server is on, as a page reported it: a page told 409 - its
// build is not the server's - says so here before it loads the document,
// and answers with the same to say it has been heard. Until this worker is
// replaced, a stored document from any other build is served from the
// network rather than the cache. Without this a phone lived in a loop for
// as long as the new worker took to install: the old worker served the old
// document from cache, the old client was told 409 on its first tap, loaded
// the document - the old one again - and so on, once per url, a document
// load per tap, for the tens of seconds a phone spends precaching.
let serverBuild = null

self.addEventListener('message', (event) => {
  const data = event.data

  if (data && data.type === 'rsc-kit:server-build' && typeof data.version === 'string') {
    serverBuild = data.version

    if (event.ports && event.ports[0]) event.ports[0].postMessage({ type: 'rsc-kit:server-build', version: serverBuild })
  }
})

// Whether a cached document may be the previous build's: the server has
// been reported on another build than the copy carries, or a newer worker
// is installing or waiting behind this one.
const maybeStale = (hit) => {
  if (!hit) return false
  if (self.registration && (self.registration.installing || self.registration.waiting)) return true

  const built = hit.headers.get('X-RSC-Version')

  return serverBuild !== null && built !== null && built !== serverBuild
}

// Whether a response may be kept at all.
//
// \`no-store\` is not advice here, it is the answer. A query defaults to
// \`private, no-store\` precisely because it may read the session, and a worker
// that files it by url alone would serve one visitor's answer to whoever signs
// in next — the Cache API has no notion of who asked. A live response is worse
// again: the clone goes on streaming long after the page that opened it is
// gone.
//
// Checked before every put, rather than only for the paths that happen to reach
// a query today. A new cacheable route added later must not have to remember
// this.
const mayStore = (response) =>
  response.ok && !(response.headers.get('Cache-Control') || '').includes('no-store')

// What a response is filed under. A payload request carries headers the url
// does not, so the url is where they have to go.
// The page's url without the key a payload request carries (payloadKey.ts):
// the key is for caches that ignore Vary, and this one files by header below.
const plainUrl = (href) => {
  const url = new URL(href)

  url.searchParams.delete('_rsc')

  return url.href
}

const keyFor = (request) => {
  if (!request.headers.get('X-RSC')) return request

  const url = new URL(plainUrl(request.url))
  url.searchParams.set('__rsc', request.headers.get('X-RSC-Segments') || '')

  return new Request(url, { headers: request.headers })
}

// Nothing cached for a request and no network: the offline page for a
// navigation, and for the boot of a page the offline page stood in for -
// the runtime asks for the payload of the url in the address bar, which is
// the one thing nothing has - the offline page's own payload, which is what
// the document on screen is. A boot only, no segments header: a navigation
// while offline still fails as itself, and the page already open keeps its
// banner. Null when there is no offline page, or nothing of it cached.
const standIn = async (request) => {
  if (!OFFLINE_URL) return null

  if (request.mode === 'navigate') return (await own(OFFLINE_URL)) ?? null

  if (request.headers.get('X-RSC') && !request.headers.get('X-RSC-Segments')) {
    return (
      (await own(
        keyFor(new Request(new URL(OFFLINE_URL, self.location.origin), { headers: { 'X-RSC': '1' } })),
        MATCH,
      )) ?? null
    )
  }

  return null
}

// The Cache API honours Vary, and a stored payload varies on X-RSC - so a
// payload warmed with one spelling of that header was a miss for a boot
// that sent another, and a precached page rendered offline with its payload
// sitting in the cache, unmatched. What Vary is for is already in the key:
// the ?__rsc=<segments> above is the one header the answer differs on.
const MATCH = { ignoreVary: true }

// The documents being fetched to go with a payload, by url - so the payloads
// of one page, asked for at several depths, fetch its document once.
const documentsInFlight = new Set()

// Whether the site moved off this origin - www to the bare domain, an old
// domain to a new one - asked when a request failed. The failure is what a
// cross-origin redirect looks like from here: a payload fetch follows it to a
// host that sends no CORS headers, and rejects exactly as it would offline.
// So the url is asked again without following redirects, and a redirect where
// a request just failed is the answer. Offline, the probe fails too.
//
// Asked rather than assumed, because this worker cannot update itself out of
// it: the browser refuses a worker script behind a redirect, so once
// /sw.js redirects, nothing replaces this worker. It served the old origin's
// stored home page from its cache, the boot that followed failed, and the
// visitor was shown the offline page on every visit - never the redirect.
function moved(request) {
  return fetch(request.url, { redirect: 'manual', cache: 'no-store', credentials: 'omit' }).then(
    (response) => response.type === 'opaqueredirect',
    () => false,
  )
}

// What the development worker does: the caches go, the worker unregisters,
// and each page it controlled is loaded again, uncontrolled, so the
// navigation reaches the redirect. Once, however many requests noticed.
let leaving = null

function leave() {
  leaving ??= (async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter((k) => k.startsWith('rsc-kit-')).map((k) => caches.delete(k)))
    const pages = await self.clients.matchAll({ type: 'window' })
    await self.registration.unregister()
    for (const page of pages) page.navigate(page.url).catch(() => {})
  })()

  return leaving
}

/** True, and on its way out, when the failed request's url now redirects. */
async function leftForMove(event, request) {
  if (!(await moved(request))) return false

  const going = leave()

  // The event may be over already - a stored page answered from the cache
  // while its refresh failed behind it - and then there is nothing to extend.
  try {
    event.waitUntil(going)
  } catch {}

  return true
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)

  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  if (immutable(url)) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            if (mayStore(response)) {
              const copy = response.clone()
              caches.open(CACHE).then((cache) => cache.put(request, copy))
            }

            return response
          }),
      ),
    )

    return
  }

  // A stored page, asked for without a query string. Cache first, and refresh
  // in the background so the next visit has the new one even if this worker
  // never updates.
  //
  // The query matters for the same reason it matters to a stored api route:
  // the build answered the bare url, and a page reading ?q= answers
  // differently for every value of it.
  //
  // Not in draft mode: the editor asked for the page as it is now, and the
  // copy is the published one. The signed cookie is HttpOnly, out of this
  // worker's reach; its hint beside it is not, where the Cookie Store is.
  if (FROZEN.has(url.pathname.replace(/\\/+$/, '') || '/') && !url.search) {
    event.respondWith(
      (self.cookieStore ? self.cookieStore.get('rsc-draft-hint').catch(() => null) : Promise.resolve(null)).then((draft) => draft ? fetch(request) :
      own(keyFor(request), MATCH).then((hit) => {
        const fresh = fetch(request)
          .then((response) => {
            if (mayStore(response)) {
              const copy = response.clone()
              caches.open(CACHE).then((cache) => cache.put(keyFor(request), copy))
            }

            return response
          })
          .catch(async (error) => {
            if (await leftForMove(event, request)) return Response.error()
            if (hit) return hit

            // Stored by the build but never visited from this browser, so
            // nothing is cached for it, and no network: the offline page is
            // the honest answer, the same as for any other navigation - and
            // its payload for the boot that follows, so the page it stood
            // in for hydrates. Without this a frozen page failed with
            // ERR_FAILED where an unstored one showed /offline, and then
            // stood inert where an unstored one hydrated.
            return (await standIn(request)) ?? Promise.reject(error)
          })

        // Not awaited when there is a hit: the point is that the visitor does
        // not wait for the network for a page that cannot have changed - and
        // a deploy is how it changes, so a copy that may be the previous
        // build's waits for the network, with the copy as the fallback.
        if (maybeStale(hit)) return fresh.catch(() => hit)

        return hit ?? fresh
      })),
    )

    return
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (mayStore(response)) {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put(keyFor(request), copy))

          // No second fetch of the page's payload here. There used to be one,
          // for offline: a document alone does not boot. But whenever this
          // worker handles a page load, the page's own boot request - the
          // same url, X-RSC: 1, no segments - comes through this worker too
          // and is cached just above. The one time it does not is a first
          // visit, before the worker controls the page, and then it did not
          // handle the page load either. So it was a duplicate request on
          // every page load, at the moment the visitor was waiting.

          // And the other way round. Moving between pages fetches payloads and
          // never documents, so a page reached only by a link had nothing to
          // serve when someone reloaded its url — it navigated fine and then
          // died on refresh, which is the half of offline nobody would trust.
          //
          // Once per url: the document is fetched only when the cache has none,
          // so this costs one extra request the first time a page is visited
          // rather than one on every navigation to it.
          if (request.headers.get('X-RSC') && !documentsInFlight.has(plainUrl(request.url))) {
            const page = plainUrl(request.url)
            const document = new Request(page)

            documentsInFlight.add(page)
            caches
              .open(CACHE)
              .then(async (cache) => {
                if (await cache.match(document)) return

                const fresh = await fetch(document).catch(() => null)

                if (fresh && mayStore(fresh)) await cache.put(document, fresh)
              })
              .finally(() => documentsInFlight.delete(page))
          }
        }

        return response
      })
      .catch(async () => {
        // Before the cache: a copy from the origin the site left is what kept
        // the visitor there.
        if (await leftForMove(event, request)) return Response.error()

        const hit = await own(keyFor(request), MATCH)

        if (hit) return hit

        // Nothing cached for this url and no network to ask.
        //
        // Falling back to the cached ROOT was worse than failing: the document
        // IS the page here, so the visitor got the home page's markup under the
        // address they asked for, and it did not hydrate — a wrong page
        // pretending to be the right one.
        //
        // An offline page is different, and is the one page that can honestly
        // stand in for another: it is about being offline, not about the url it
        // appears under. Navigations only — a payload request answered with a
        // document would be decoded as one and throw.
        const stood = await standIn(request)

        if (stood) return stood

        // Letting it fail says what is true, and a page already open is
        // unaffected.
        return Response.error()
      }),
  )
})
`

/**
 * Write the worker beside the assets it caches.
 *
 * The version is a hash of what is being precached rather than a build id from
 * the environment. The names are content-hashed already, so a build that
 * changed nothing produces the same list and leaves the visitor's cache alone,
 * and a build that changed anything produces a different one — which is the
 * whole of cache invalidation, without asking anyone to set a variable.
 */
/**
 * Write the web app manifest into the client output, beside the assets.
 *
 * Into the same directory the browser is served from, because that is where a
 * relative icon path resolves — a manifest served from somewhere else resolves
 * its icons somewhere else too, and the failure is a browser that quietly does
 * not offer to install.
 */
/**
 * The manifest an app declared beside its routes.
 *
 * `src/app/manifest.ts`, default-exporting the object — the same shape every
 * other thing about a route tree takes here, and the reason this is a file
 * rather than a `vite.config.ts` key. A manifest is not build configuration
 * any more than a page is; it is one more thing the app declares about itself,
 * and it belongs where the app is.
 *
 * Evaluated with the TypeScript stripped rather than imported: this runs while
 * the plugin is being constructed, long before there is a module graph to pull
 * it through, and importing an app module here would drag its imports in with
 * it. The file is a literal object by contract, which is all that has to parse.
 */
export function declaredManifest(appDir: string): WebManifestOptions | null {
  for (const extension of ['ts', 'tsx', 'js', 'mjs']) {
    const file = join(appDir, `manifest.${extension}`)

    if (!existsSync(file)) continue

    const source = readFileSync(file, 'utf-8')
    // The object literal after `export default`, with a `satisfies` or `as`
    // annotation tolerated after it — which is how anyone who wants the type
    // checked will actually write the file, and getting that wrong would refuse
    // the recommended spelling.
    //
    // A manifest that is not a literal — computed, imported from elsewhere — is
    // refused loudly rather than silently ignored, because the failure would
    // otherwise be an app that is simply not installable with nothing said.
    const match = /export\s+default\s+(\{[\s\S]*\})(?:\s+(?:satisfies|as)\s+[\w.<>\[\]| ]+)?\s*;?\s*$/.exec(
      source.trim(),
    )

    if (!match) {
      throw new Error(
        `[rsc-kit] app/manifest.${extension} must default-export an object literal.\n` +
          'It is read at build time, before there is a module graph to evaluate it in, so it ' +
          'cannot be computed or imported from elsewhere.',
      )
    }

    try {
      // Function rather than JSON.parse: the file is TypeScript source with
      // unquoted keys, trailing commas and comments in it, none of which JSON
      // accepts and all of which are ordinary in a file a person edits.
      return new Function(`return (${match[1]})`)() as WebManifestOptions
    } catch (error) {
      throw new Error(`[rsc-kit] Could not read app/manifest.${extension}: ${(error as Error).message}`)
    }
  }

  return null
}

/**
 * Copy the icons and share images into the client output.
 *
 * They live in `app/` so the build can read them - an icon's filename decides
 * what goes in the manifest - but a browser has to be able to fetch them, and
 * nothing serves `app/`. Copied rather than symlinked: the output is what gets
 * deployed, and a link into a source tree that is not deployed points nowhere.
 */
function copyAppAssets(clientDir: string): void {
  if (!existsSync(clientDir)) return

  for (const file of rootFiles) {
    copyFileSync(join(sourceDir, 'app', file), join(clientDir, file))
  }

  const all = allAppAssets(foundAssets)

  if (all.length === 0) return

  for (const asset of all) {
    const to = join(clientDir, assetFile(asset.href.slice(1)))

    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(join(sourceDir, 'app', asset.file), to)
  }

  log(`icons: ${all.length} copied from app/`)

  // A launch screen whose size no device has would be a media query that
  // matches nothing - served, linked from no page, shown to no one. Named
  // here, with the sizes that do exist a click away in the guide.
  const unmatched = foundAssets.appleSplash.filter((splash) => splash.media === null).map((splash) => splash.file)

  if (unmatched.length) {
    log(
      `apple-splash: ${unmatched.join(', ')} ${unmatched.length === 1 ? 'matches' : 'match'} no iPhone or iPad screen, ` +
        "so no page links to it. Name each file by the device's size in pixels, portrait or landscape - " +
        'apple-splash-1179x2556.png is an iPhone 15. The sizes are in the PWA guide.',
    )
  }
}

function writeWebManifest(clientDir: string, options: WebManifestOptions): void {
  if (!existsSync(clientDir)) return

  writeFileSync(join(clientDir, MANIFEST_PATH.slice(1)), webManifest(options))

  const warning = manifestWarning(options)

  if (warning) log(warning)
  else if (!options.screenshots?.length)
    log(
      `manifest: ${options.name} is installable. Chrome shows its basic install sheet; ` +
        'a screenshot-wide-*.png and screenshot-narrow-*.png in app/ get the richer one.',
    )
  else log(`manifest: ${options.name} is installable`)
}

/**
 * The url a navigation falls back to when nothing else can answer it.
 *
 * An ordinary route at /offline, and it has to be one the build STORED — a
 * page that renders per request cannot be served when there is no request to
 * be made. So a dynamic /offline is refused as a fallback rather than
 * precached and found wanting at the one moment it matters, and the build says
 * which read did it.
 */
export function offlineFallback(frozen: string[], results: PrerenderResult[]): string | null {
  const found = results.find((r) => r.url === '/offline')

  if (!found) return null

  if (!frozen.includes('/offline')) {
    // The reason already reads "dynamic — called cookies()", and this sentence
    // has said "not stored" by the time it gets there, so the prefix would say
    // it twice with a dash in the middle of both. A shell's reason is a
    // sentence of its own - "connection() awaited by AuthLinks streams per
    // request; the rest is stored" - and takes no "it" in front, and the
    // part about the rest being stored is not the point here.
    const why =
      found.type === 'shell'
        ? (found.reason?.replace(/; the rest is stored$/, '') ?? null)
        : found.reason
          ? 'it ' + found.reason.replace(/^dynamic — /, '')
          : null

    log(
      'offline: /offline cannot be the fallback' +
        (why ? `, because ${why}` : '') +
        '. A fallback has to be servable with no network at all.',
    )

    return null
  }

  return '/offline'
}

/**
 * The app's own service worker code, if it wrote any.
 *
 * `src/app/sw.js`, copied next to the generated worker and imported by it. Plain
 * javascript rather than TypeScript, and that is not an oversight: it is
 * evaluated by the browser in a worker scope with no build step in front of it,
 * so what is written is what runs. Calling it .js says so.
 *
 * This is the only way to add an event this package does not handle — push,
 * notificationclick, sync — without giving up everything the generated worker
 * does. There is no option for it because there is nothing to configure: the
 * file is there or it is not.
 */
function copyServiceWorkerExtra(clientDir: string): string | null {
  const source = join(sourceDir, 'app', 'sw.js')

  if (!existsSync(source)) return null

  copyFileSync(source, join(clientDir, 'sw-app.js'))

  return '/sw-app.js'
}

/**
 * Whether a public file is worth fetching before it is asked for.
 *
 * The precache is what lets the app boot with no network: the scripts, the
 * stylesheets, the fonts, the manifest and its icons. Everything else in
 * public/ - an image, a wasm module, the share card - is cached the first
 * time it is used, which is what the fetch handler does for any hashed
 * asset. Precaching all of it made an install cost a megabyte before the
 * visitor had seen a page: 765 kB of it a webp encoder, the rest a png no
 * browser ever renders.
 */
export function bootsTheApp(file: string): boolean {
  if (/\.(?:m?js|css|woff2?|webmanifest|json)$/i.test(file)) return !/\.wasm\.js$/i.test(file)
  if (/(?:^|\/)(?:icon|apple-icon|favicon)[^/]*\.(?:png|ico|svg)$/i.test(file)) return true

  return false
}

/**
 * A service worker's version: a hash of everything it serves cache-first.
 *
 * It used to be the precache list alone - the hashed file names - on the
 * reasoning that a deploy changes them. A deploy that changes a stored page
 * and no client script does not: the list was the same, so sw.js was byte
 * for byte the same, the browser saw no update, and the worker went on
 * serving the previous build's page from its cache, cache-first, because "a
 * deploy changes VERSION and sweeps this cache". Reproduced: deploy build B
 * over A, reload, and the page is A; only the load after the background
 * refresh shows B. So the stored pages' bytes are in it too, and a deploy
 * that changes what the worker holds is a new worker.
 */
export function workerVersion(precache: string[], storedDir: string | null): string {
  const version = createHash('sha256')

  version.update(precache.join('\n'))

  if (storedDir && existsSync(storedDir)) {
    const stored: string[] = []
    const walkStored = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)

        if (entry.isDirectory()) walkStored(path)
        // Not a revalidate page's build copy: the worker never serves one
        // cache-first, and its bytes - its builtAt above all - change on
        // every build, which made every build a new worker.
        else if (!entry.name.includes('.isr.')) stored.push(path)
      }
    }

    walkStored(storedDir)

    for (const path of stored.sort()) {
      version.update('\n' + relative(storedDir, path) + '\n')
      version.update(readFileSync(path))
    }
  }

  return version.digest('hex').slice(0, 12)
}

/**
 * The edge contract's build: what an edge checks a cached page against.
 *
 * Not the client's build id, which is what a browser tab is told and covers
 * only what the browser downloads - a release that changed only what the
 * server renders kept it, and an edge holding the old page would have served
 * it, or joined it to the new server's holes. So it is that id and the bytes
 * of every stored document and postponed state. A server change that reaches
 * one is a new build to the edge; one that leaves them all byte for byte the
 * same is not, because what the edge holds is then this build's. A tab is not
 * made to reload for either.
 */
export function edgeBuildId(clientBuild: string, storedDir: string): string {
  const id = createHash('sha256')

  id.update(clientBuild)

  const pages: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)

      if (entry.isDirectory()) walk(path)
      // A revalidate page's build copy is data the edge refreshes on its own
      // clock, not the build's shape: its bytes change with the data.
      else if (/\.(?:html|postponed\.json)$/.test(entry.name) && !entry.name.includes('.isr.')) pages.push(path)
    }
  }

  if (existsSync(storedDir)) walk(storedDir)

  for (const path of pages.sort()) {
    id.update('\n' + relative(storedDir, path) + '\n')
    id.update(readFileSync(path))
  }

  return id.digest('hex').slice(0, 16)
}

/**
 * Give a static page a payload it can boot from without the app.
 *
 * A page the build wrote whole hydrates from its stored payload, which it
 * fetched from its own url with X-RSC - a request an edge passes to the app,
 * so a page the edge answered whole still woke a sleeping app on every visit
 * from a browser. So its payload is copied to a hashed asset, served as
 * immutable like every other, and the document names it: a preload, so the
 * fetch starts as the head parses, and a meta the client boots from. Its
 * layouts ride the meta, since an asset carries no X-RSC-Layouts.
 *
 * Only for the pages the marker lists: a guarded page's payload at a public
 * url would be read past its guard. Returns the paths it could do it for.
 */
export function storedPayloadAssets(
  staticDir: string,
  clientDir: string,
  pages: readonly { path: string; key: string }[],
): string[] {
  const done: string[] = []
  const attribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

  for (const { path, key } of pages) {
    const htmlFile = join(staticDir, `${key}.html`)
    const flightFile = join(staticDir, `${key}.flight`)

    if (!existsSync(htmlFile) || !existsSync(flightFile)) continue

    const html = readFileSync(htmlFile, 'utf8')
    const at = html.indexOf('</head>')

    if (at === -1) continue

    const flight = readFileSync(flightFile)
    const name = `${createHash('sha256').update(flight).digest('hex').slice(0, 16)}.rsc`
    const url = `/assets/_rsc/${name}`

    mkdirSync(join(clientDir, 'assets', '_rsc'), { recursive: true })
    writeFileSync(join(clientDir, 'assets', '_rsc', name), flight)

    let layouts: string[] = []

    try {
      layouts =
        (JSON.parse(readFileSync(join(staticDir, `${key}.meta.json`), 'utf8')) as { layouts?: string[] }).layouts ?? []
    } catch {
      continue
    }

    writeFileSync(
      htmlFile,
      html.slice(0, at) +
        `<link rel="preload" as="fetch" crossorigin="" href="${attribute(url)}"/>` +
        `<meta name="rsc-kit:payload" content="${attribute(url)}" data-layouts="${attribute(layouts.join(','))}"/>` +
        html.slice(at),
    )

    done.push(path)
  }

  return done
}

function writeServiceWorker(
  clientDir: string,
  frozen: string[] = [],
  offlineUrl: string | null = null,
  // The pages the build stored, which the worker serves cache-first. Their
  // bytes are part of what a version is - see below.
  storedDir: string | null = null,
): void {
  if (!existsSync(clientDir)) return

  // Before the walk, so it lands in the precache with everything else. The
  // worker importScripts it while evaluating, which is the one moment it cannot
  // go to the network for it — a worker whose import fails does not start, and
  // then nothing is cached at all.
  const extra = copyServiceWorkerExtra(clientDir)

  const files: string[] = []

  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      // Not itself, and not a map: a debugger asks for those, a visitor does
      // not, and precaching them doubles what an install costs.
      if (entry.name === 'sw.js' || entry.name.endsWith('.map')) continue

      const path = join(dir, entry.name)

      if (entry.isDirectory()) walk(path, `${prefix}${entry.name}/`)
      else if (bootsTheApp(`${prefix}${entry.name}`)) files.push(`${prefix}${entry.name}`)
    }
  }

  walk(clientDir, '')

  const precache = ['/', ...files.map((file) => `/${file}`)].sort()

  const versionHash = workerVersion(precache, storedDir)

  writeFileSync(join(clientDir, 'sw.js'), SERVICE_WORKER(versionHash, precache, frozen, offlineUrl, extra))

  log(
    `offline: ${precache.length} files precached as rsc-kit-${versionHash}` +
      (offlineUrl ? `, falling back to ${offlineUrl}` : '') +
      (extra ? ', with app/sw.js' : ''),
  )
}

/**
 * The rsc bundle the build just wrote, whatever it decided to call it.
 *
 * Two things were assumed here and both were wrong for somebody. The directory
 * was assumed to be <outDir>/dist/rsc, which Nitro does not use — it builds the
 * environment under node_modules/.nitro. And the file was assumed to be
 * index.js, which Vite only emits for a package that declares `type: module`;
 * everyone else got index.mjs. Either miss returned quietly, and a build that
 * prerendered nothing printed exactly what a build with no pages to freeze
 * prints.
 */
function resolveRscBundle(dir: string): string | null {
  for (const name of ['index.js', 'index.mjs']) {
    const candidate = join(dir, name)

    if (existsSync(candidate)) return candidate
  }

  return null
}

/**
 * Every server action the bundle registered, from the plugin's own table.
 *
 * Only the app's: the engine registers a few of its own and they are not the
 * project's to be warned about.
 */
function knownActionsOf(config: { plugins: readonly unknown[] }, root: string): KnownAction[] {
  const api = getPluginApi(config as never)
  const metaMap = api?.manager?.serverReferences?.metaMap

  if (!metaMap) return []

  const out: KnownAction[] = []

  for (const meta of metaMap.values()) {
    if (meta.importId.includes('/node_modules/')) continue

    const file = relative(root, meta.importId.split('?')[0] ?? meta.importId)

    for (const name of meta.exportNames) {
      out.push({ id: `${meta.referenceKey}#${name}`, name, file })
    }
  }

  return out
}

/** One action as the build found it: where it is, and who may call it. */
export interface AuditedAction {
  id: string
  name: string
  file: string
  client: boolean
  query: boolean
  /** action.ts's ActionStanding, with a backend action's own read from rsc-host.json. */
  standing: 'guarded' | 'public' | 'engine' | 'undeclared'
  /** Declared its input with `.input()`. */
  input: boolean
  /** Declared bound arguments with `.args()`. */
  args: boolean
}

async function auditActions(engine: unknown, known: KnownAction[]): Promise<AuditedAction[]> {
  const audit = (
    engine as {
      auditActions?: (ids: string[]) => Promise<
        {
          id: string
          client: boolean
          query: boolean
          standing: string
          input: boolean
          args: boolean
          target: string | null
        }[]
      >
    }
  ).auditActions

  if (!audit || known.length === 0) return []

  const byId = new Map(known.map((k) => [k.id, k]))

  // The engine's own action is never the app's to be told about.
  return (await audit(known.map((k) => k.id)))
    .filter((a) => a.standing !== 'engine')
    .map((a) => {
      const at = byId.get(a.id)!
      // A backend's stub stands as the backend declared it. One rsc-host.json
      // does not name - written by hand, or from an option - is not declared.
      const standing =
        a.standing === 'host'
          ? ((a.target !== null ? hostActionStandings[a.target] : undefined) ?? 'undeclared')
          : (a.standing as AuditedAction['standing'])

      return {
        ...at,
        // The backend's own name, which is what its author knows it by.
        name: a.standing === 'host' && a.target !== null ? a.target : at.name,
        file: a.standing === 'host' ? 'backend' : at.file,
        client: a.client,
        query: a.query,
        standing,
        input: a.input,
        args: a.args,
      }
    })
}

/**
 * Every action is guarded or public (action.ts, ActionStanding). Prints the
 * public ones, which anyone may call, and throws naming each undeclared one.
 * Its own function so a build that stores nothing checks the same way.
 */
/**
 * The name a "use server" function written inside another function had, or
 * null for a module's own export. plugin-rsc hoists one to an export named
 * $$hoist_<n>_<name>, which is what the audit sees.
 */
export function inlineName(name: string): string | null {
  const hoisted = /^\$\$hoist_\d+(?:_(.+))?$/.exec(name)

  return hoisted ? (hoisted[1] ?? '(anonymous)') : null
}

function reportActions(audited: AuditedAction[], bundle: string): Error | null {
  // For the app's own tests (createTestApp().actions()); written before any
  // failure, as the report is, so the failing build can be looked at.
  const file: ActionsFile = { version: 1, actions: audited }

  writeFileSync(join(dirname(bundle), ACTIONS_FILE), JSON.stringify(file, null, 2) + '\n')

  const listed = (actions: AuditedAction[]) => {
    const byFile = new Map<string, string[]>()

    for (const a of actions) byFile.set(a.file, [...(byFile.get(a.file) ?? []), a.name])

    return [...byFile].map(([file, names]) => `${names.join(', ')} (${file})`).join('; ')
  }

  const open = audited.filter((a) => a.standing === 'public')

  if (open.length > 0) {
    console.log(`\n  \u2139  ${open.length} public, callable by anyone: ${listed(open)}`)
  }

  const undeclared = audited.filter((a) => a.standing === 'undeclared')

  if (undeclared.length === 0) return null

  const word =
    undeclared.length === 1
      ? 'export of a "use server" module is not declared an action'
      : 'exports of "use server" modules are not declared actions'

  const inline = undeclared.some((a) => inlineName(a.name) !== null)

  return new Error(
    `[rsc-kit] ${undeclared.length} ${word}:\n` +
      undeclared
        .map((a) => {
          const named = inlineName(a.name)

          return named === null
            ? `       ${a.name} (${a.file})`
            : `       ${named}, an inline "use server" function (${a.file})`
        })
        .join('\n') +
      '\n     Every export of a "use server" module is a public endpoint. Build it from an action client:\n' +
      '     with a check (.use), or .public() if anyone may call it. Or stop exporting it.\n' +
      (inline
        ? '     An inline "use server" function cannot say who may call it: move it into a "use server" module,\n' +
          '     built from an action client, and pass what it closed over with .bind() and .args(schema).\n'
        : '') +
      '     A backend action is declared where it is written: a guard, or #[PublicAction] / rsckit.Public.',
  )
}

/**
 * Inlined into a page with no runtime when it is at most this big on the
 * wire. The point is the round trip, not the bytes: a stylesheet that
 * compresses to a few KB costs a whole trip before anything paints, while a
 * large one is better fetched once and cached across pages. Measured
 * gzipped, because that is what travels - a sheet of @font-face
 * declarations is long and compresses to almost nothing.
 */
const INLINE_STYLESHEET_LIMIT = 10 * 1024

export function smallStylesheetReader(
  assetsDir: string,
  setting: 'auto' | true | number,
): (href: string) => string | null {
  const limit = setting === true ? Infinity : setting === 'auto' ? INLINE_STYLESHEET_LIMIT : setting

  return (href) => {
    if (!href.startsWith('/') || href.includes('..')) return null

    try {
      const css = readFileSync(join(assetsDir, href), 'utf-8')

      return gzipSync(css).length > limit ? null : css
    } catch {
      return null
    }
  }
}

/** A server action the bundle registered: where it is and what it is called. */
export interface KnownAction {
  id: string
  name: string
  file: string
}

async function prerenderAfterBundles(
  ...args: Parameters<typeof prerenderBundles>
): ReturnType<typeof prerenderBundles> {
  if (!hostCallsCommand) return prerenderBundles(...args)

  const [{ buildProcess }, { installBuildAnswerer }] = await Promise.all([
    import('./buildProcess.js'),
    import('./buildScope.js'),
  ])
  const backend = buildProcess(hostCallsCommand)
  const uninstall = installBuildAnswerer(backend)

  try {
    return await prerenderBundles(...args)
  } finally {
    uninstall()
    backend.close()
  }
}

async function prerenderBundles(
  bundle: string | null,
  staticDir: string,
  assetsDir: string,
  knownActions: KnownAction[] = [],
): Promise<{
  frozen: string[]
  results: PrerenderResult[]
  shells: ReturnType<typeof edgeShells>
  routes: RouteManifest['routes']
  pathKey: (url: string) => string
  build: string | undefined
}> {
  // A missing bundle used to be a silent `return`, and under Nitro it was the
  // normal case: the path was assumed to be <outDir>/dist/rsc/index.js, Nitro
  // builds the rsc environment somewhere else entirely, and so every Nitro app
  // — every scaffolded app, and Laravel — prerendered nothing at all. No
  // classification printed, no route frozen, and every page renders per
  // visitor. The caller resolves the path from the environment now, so this is
  // back to being the impossible case it reads as.
  if (!bundle) {
    throw new Error(
      '[rsc-kit] The build produced no rsc bundle to prerender from.\n' +
        'Prerendering renders the app, so it needs the bundle the build just wrote.',
    )
  }

  const [
    { prerender, NotPrerenderable, renderFailureAdvice, summary, legend, notes, clientJsSize, pathKey: pathKeyOf },
    { writeTo },
    { prerenderApiRoutes },
  ] = await Promise.all([import('./prerender.js'), import('./files.js'), import('./apiPrerender.js')])

  // Cleared first: a route that changes classification between builds
  // otherwise leaves its old shell on disk and the host goes on serving it.
  // Nothing warns — the page loads, with content from the previous build.
  rmSync(staticDir, { recursive: true, force: true })

  const engine = (await import(pathToFileURL(bundle).href)) as never
  const mark: Record<string, string> = {
    frozen: '○',
    kept: '↻',
    shell: '◐',
    blocked: '✗',
    error: '✗',
  }
  let failed = 0

  // Weighed from the page the prerenderer just wrote, so the column is what
  // that page actually loads rather than a total every route is charged for.
  const weigh = weighClientJs(assetsDir)
  const sized = new Map<string, number>()
  const pending: { line: string; bytes: number | null; extra: string[] }[] = []

  // Every result as it lands, so a refusal still has the whole table.
  //
  // prerender() throws NotPrerenderable when a page blocked above every
  // boundary, and it used to throw past everything below: no table printed,
  // no report written. The terminal got the advice; the report on disk was
  // the previous build's, and an agent reading it through the MCP server was
  // told the routes were fine, as of some minutes ago. A build that refuses
  // is the build an agent most needs written down.
  const collected: PrerenderResult[] = []
  // Stored pages whose share urls went out relative - see relativeShareUrls.
  const relativeShares: { url: string; found: string[] }[] = []
  let refusal: InstanceType<typeof NotPrerenderable> | null = null
  let results: PrerenderResult[]

  const build = await (engine as { buildId?: () => Promise<string> }).buildId?.()

  try {
    results = await prerender({
      engine,
      write: writeTo(staticDir),
      // Stamp every shell with the build that froze it. The host reads it
      // back and refuses to resume one from another build: a postponed
      // state names components by whatever that build's minifier called
      // them, and replayed against a different bundle React finds the
      // wrong name in every slot. Unstamped - which is what every build
      // before this one wrote - the host cannot tell and resumes anyway.
      version: build,
      serviceWorker: offline,
      stylesheet: inlineStylesheets === false ? undefined : smallStylesheetReader(assetsDir, inlineStylesheets),
      onResult: (r) => {
        collected.push(r)

        if (r.type === 'error' || r.type === 'blocked') failed++

        const key = pathKeyOf(r.url)
        const file = [`${key}.html`, `${key}.isr.html`, `${key}.ppr.html`]
          .map((name) => join(staticDir, name))
          .find((path) => existsSync(path))

        const html = file ? readFileSync(file, 'utf-8') : null
        const bytes = html === null ? null : weigh(html)
        const relative = html === null ? [] : relativeShareUrls(html)

        if (relative.length > 0) relativeShares.push({ url: r.url, found: relative })

        if (bytes !== null) sized.set(r.url, bytes)

        pending.push({
          line: `  ${mark[r.type] ?? ' '}  ${r.url}`,
          bytes,
          extra: [
            ...(r.reason ? [`     ${r.reason}`] : []),
            ...(r.note ? [`     ${r.note}`] : []),
            ...(r.warning ? [`     ⚠  ${r.warning}`] : []),
          ],
        })
      },
    })
  } catch (error) {
    if (!(error instanceof NotPrerenderable)) throw error

    refusal = error
    results = collected
  }

  // After the pages, sharing their output. An api route is a url the build
  // either answered or could not, which is the same question the table above
  // is already answering — a second list under its own heading would be two
  // places to look for one fact.
  const manifest = (engine as { manifest(): import('./manifest.js').RouteManifest }).manifest()
  const apis = await prerenderApiRoutes(engine, manifest, writeTo(staticDir))

  // A sitemap the build writes itself, when the app wrote none: every url
  // it stored or was told about, minus the guarded ones. It needs the site's
  // host, which the root layout's metadataBase is for; without one there is
  // nothing to write and the report says so once.
  const writesSitemap = manifest.apis?.some((api) => api.name === 'app/sitemap.xml/route')
  const hasSitemapFile = rootFiles.includes('sitemap.xml')

  if (!writesSitemap && !hasSitemapFile) {
    // The source first, then the app itself: a metadataBase computed from
    // the environment - new URL(process.env.SITE_URL) - is not a literal the
    // source can be read for, but the bundle is loaded by now and knows it.
    const base = rootMetadataBase(join(sourceDir, 'app')) ?? (await loadedMetadataBase(engine, manifest))

    if (base) {
      const xml = automaticSitemap(results, manifest.routes, base)
      const stored = JSON.stringify({
        status: 200,
        headers: [['content-type', 'application/xml; charset=utf-8']],
        body: xml,
        varies: false,
      })

      await writeTo(staticDir)('sitemap.xml.api.json', stored)
      pending.push({
        line: '  ○  /sitemap.xml',
        bytes: null,
        extra: [
          `     written by the build: ${xml.split('<url>').length - 1} urls; a sitemap.ts beside the root layout replaces it`,
        ],
      })
    } else {
      pending.push({
        line: '  -  /sitemap.xml',
        bytes: null,
        extra: [
          rootMentionsMetadataBase(join(sourceDir, 'app'))
            ? "     not written: the root layout's metadataBase gave no url at build time - is the variable it reads set for the build?"
            : '     not written: the root layout has no metadataBase to make the urls absolute',
        ],
      })
    }
  }

  for (const api of apis) {
    pending.push({
      line: `  ${api.type === 'frozen' ? '○' : 'ƒ'}  ${api.url}`,
      bytes: null,
      extra: [...(api.reason ? [`     ${api.reason}`] : []), ...(api.warning ? [`     ⚠  ${api.warning}`] : [])],
    })
  }

  // Printed together rather than as each route lands, because a column has to
  // line up and the widest url is not known until the last one is in.
  const column = Math.max(...pending.map((p) => p.line.length)) + 2

  for (const row of pending) {
    const size = row.bytes === null ? '' : clientJsSize(row.bytes)

    console.log(size ? row.line.padEnd(column) + size : row.line)

    for (const line of row.extra) console.log(line)
  }

  const count = (type: string) => results.filter((r) => r.type === type).length

  // The actions, after the routes. Who may call each is a mark on the loaded
  // function, so the bundle is asked; the answer is the one fact about an
  // action nothing else in the app states. Thrown once the report is written.
  const audited = await auditActions(engine, knownActions)
  const undeclared = reportActions(audited, bundle)

  // Server files importing cache from React. Its cache() memoises on the
  // dispatcher a render installs, so in a guard, an action, an api route or
  // the SSR pass it calls straight through - no dedupe, no error, the helper
  // runs twice. The difference is silent, which is why this line exists.
  const reactCache = reactCacheImports(sourceDir)

  if (reactCache.length > 0) {
    console.log(
      `\n  \u26a0  ${reactCache.length} server ${reactCache.length === 1 ? 'file imports' : 'files import'} cache from 'react': ` +
        reactCache.join(', '),
    )
    console.log(
      "     React's cache() dedupes only inside a component render; in a guard, an action or\n" +
        '     an api route it calls straight through. Import it from @rsc-kit/core/cache instead.',
    )
  }

  // Stored pages whose og:image, og:url, twitter:image, canonical or hreflang
  // went out relative. Silent otherwise: the page looks right in a browser,
  // dev warns only for pages it renders, and a stored page is not rendered
  // again - a metadataBase reading a variable the build did not have leaves
  // every link preview without a card until the next build.
  if (relativeShares.length > 0) {
    const shown = relativeShares.slice(0, 5)

    console.log(
      `\n  \u26a0  ${relativeShares.length} stored ${relativeShares.length === 1 ? 'page has' : 'pages have'} share urls left relative: ` +
        shown.map((p) => `${p.url} (${p.found.join(', ')})`).join('; ') +
        (relativeShares.length > shown.length ? `; and ${relativeShares.length - shown.length} more` : ''),
    )
    console.log(
      '     Nothing set a metadataBase at build, so Slack, X and iMessage show no card for these pages\n' +
        "     until the next build. Set the variable the root layout's metadataBase reads (APP_URL) for\n" +
        "     the build, or write the urls in full. A build that can't be given the address can leave\n" +
        '     these pages to their first visit: export const revalidate and export const prerender = false.',
    )
  }

  // Server files whose code, or a library's under them, reaches a hook on the
  // server (clientImports.ts). The render that calls one fails naming React,
  // not the file; this names the file, the package and the hook.
  if (clientLibraryImports.length > 0) {
    console.log(
      `\n  \u2139  ${clientLibraryImports.length} server ${clientLibraryImports.length === 1 ? 'file reaches' : 'files reach'} client-only React: ` +
        clientLibraryImports
          .map(
            (c) =>
              `${c.file} (${c.packages.length > 0 ? `${c.packages.join(', ')}: ` : ''}${c.calls.join(', ')}${c.from ? `; imported by ${c.from}` : ''})`,
          )
          .join('; '),
    )
    console.log(
      '     The server has none of these, so a render that calls one fails with "... is not a function".\n' +
        '     A file that only wraps client components wants "use client" - as shadcn ships it. A library\n' +
        '     export holding a hook the page never renders is fine.',
    )
  }

  // Written from the rows that were just printed rather than recomputed: the
  // report and the terminal must not be able to disagree about what happened.
  writeFileSync(
    join(outDir, REPORT_FILE),
    buildReport(
      results.map((r) => ({
        url: r.url,
        component: r.component,
        type: r.type,
        reason: r.reason,
        warning: r.warning ?? null,
        note: r.note ?? null,
        clientJs: sized.get(r.url) ?? null,
      })),
      apis.map((a) => ({
        url: a.url,
        name: a.name,
        type: a.type,
        reason: a.reason,
        warning: a.warning ?? null,
      })),
      audited,
      reactCache,
      clientLibraryImports,
    ),
  )

  const note = notes(results)
  const counted = [...results, ...apis]

  console.log(`
${legend(counted)}

  ${summary(counted)}${note ? `\n\n${note}` : ''}`)

  // The table and the report are on disk. Now the refusal, in its own words.
  if (refusal) throw new Error(refusal.message)

  if (undeclared) throw undeclared

  if (failed > 0) {
    throw new Error(
      `[rsc-kit] ${failed} route${failed === 1 ? '' : 's'} failed to render.\n` +
        '\n' +
        renderFailureAdvice(results.filter((r) => r.type === 'error' || r.type === 'blocked')),
    )
  }

  // The urls whose answer cannot change until the next build. The service
  // worker serves these from its cache first rather than asking the network
  // and falling back — see writeServiceWorker.
  //
  // Two narrowings beyond "frozen", and neither is redundant even though the
  // worker would survive without them. A guarded route IS frozen — the guard
  // is a serving decision, not a build one — but its response is per visitor
  // and must never be read from a cache that has no notion of who asked. A
  // redirect is stored as a destination rather than a page, so there is no
  // document to serve from a cache at all.
  //
  // Both are already refused downstream: a guarded response carries no-store
  // and a 3xx is not `ok`. Saying it here as well means the list means what it
  // says, rather than being a wider list that happens to be filtered later.
  const guarded = new Set(manifest.routes.filter((r) => r.middleware?.length).map((r) => r.component))

  return {
    frozen: results
      .filter((r) => r.type === 'frozen' && !guarded.has(r.component))
      .filter((r) => existsSync(join(staticDir, pathKeyOf(r.url) + '.html')))
      .map((r) => r.url),
    results,
    shells: edgeShells(results, manifest.routes, manifest.build?.subdomains ?? []),
    routes: manifest.routes,
    pathKey: pathKeyOf,
    build,
  }
}

/**
 * Weighs the javascript one stored page makes the browser download.
 *
 * Read back out of the html rather than worked out from the module graph,
 * because the html is the answer: React writes a modulepreload for every chunk
 * the page needs, so whatever is in there is what the browser fetches. Nothing
 * here has to agree with the bundler about anything.
 *
 * Gzipped, and each chunk weighed once however many pages name it — the same
 * three files appear on every route and compressing them per page is the whole
 * cost of this function.
 *
 * Returns null when there is no page to weigh, which is a route rendered on
 * demand. A build must not fail over a column it prints for information.
 */
function weighClientJs(assetsDir: string): (html: string) => number | null {
  const weighed = new Map<string, number>()

  const bytesOf = (asset: string): number => {
    const cached = weighed.get(asset)

    if (cached !== undefined) return cached

    const file = join(assetsDir, asset)
    const bytes = existsSync(file) ? gzipSync(readFileSync(file)).byteLength : 0

    weighed.set(asset, bytes)

    return bytes
  }

  return (html: string) => {
    if (!html) return null

    const named = new Set<string>()

    // Split rather than matched: /assets/name.js is the only shape written, and
    // a regex over a whole document is the slower half of this function.
    for (const piece of html.split('/assets/').slice(1)) {
      const name = piece.split(/["'\s)]/)[0]

      if (name.endsWith('.js')) named.add('assets/' + name)
    }

    let total = 0

    for (const asset of named) total += bytesOf(asset)

    return total
  }
}

/**
 * Turn the frozen output into a directory a static host can serve.
 *
 * Part of the build rather than a script the app writes, for the same reason
 * prerendering is: it needs the results the build already has, and the engine
 * bundle they came from is somewhere only the build knows. That path used to be
 * stable enough to hard-code in an example — `build/dist/rsc/index.js` — and it
 * is not any more, because Nitro builds the rsc environment under
 * node_modules. A script asking for it would be a script that breaks.
 *
 * RSC_EXPORT_FORCE writes the site anyway and reports what it left out, which
 * is how an app is moved towards being exportable. Without it a route that
 * could not be frozen fails the build, because a shell on a static host is a
 * page that loads and then stays empty forever.
 */
async function exportAfterPrerender(results: PrerenderResult[], staticDir: string, assetsDir: string): Promise<void> {
  const [{ exportSite, NotExportable }, { writeTo, prerenderedFrom, copyPublic, exportStoredAnswers }] =
    await Promise.all([import('./export.js'), import('./files.js')])

  try {
    const { pages, refused } = await exportSite({
      results,
      read: prerenderedFrom(staticDir),
      write: writeTo(exportPath),
      manifest: routeManifest() as never,
      // Every file a server would have answered as a file: the app's own
      // public/ - which Nitro copies itself, so it is not in the client
      // output - and then the client output, not only assets/: the icons and
      // share image, the web manifest, the service worker.
      assets: async () => {
        const own = join(projectRoot, 'public')

        if (existsSync(own)) await copyPublic(own, exportPath)()
        await copyPublic(assetsDir, exportPath)()
      },
      force: process.env.RSC_EXPORT_FORCE === '1',
    })

    console.log(`\n  Exported ${pages} page${pages === 1 ? '' : 's'} to ${relative(projectRoot, exportPath)}`)

    if (refused.length > 0) {
      console.log(`  Left out ${refused.length}: ${refused.map((r) => r.url).join(', ')}`)
    }

    // Stored route.ts answers - robots.txt, sitemap.xml, a JSON feed - as
    // the files they are. A static host types a file by its extension, so an
    // answer at a url without one cannot keep its content type: said, not
    // written as something it was not.
    const answers = await exportStoredAnswers(staticDir, exportPath)

    if (answers.written.length > 0) {
      console.log(
        `  Exported ${answers.written.length} route answer${answers.written.length === 1 ? '' : 's'}: ${answers.written.join(', ')}`,
      )
    }

    if (answers.skipped.length > 0) {
      console.log(
        `  Left out ${answers.skipped.length} route answer${answers.skipped.length === 1 ? '' : 's'}: ` +
          answers.skipped.map((s) => `${s.url} (${s.why})`).join(', '),
      )
    }
  } catch (error) {
    if (!(error instanceof NotExportable)) throw error

    throw new Error(`[rsc-kit] ${error.message}`)
  }
}

/**
 * Two pages at one url. A route group adds nothing to the url, so
 * (home)/page.tsx and (preview)/(home)/page.tsx are both / - and the first
 * found answered while the other was never reached, with nothing said. A
 * parameter's name does not tell two urls apart either: [id] and [slug] in
 * one place match the same requests.
 */
/**
 * The host hostUrl() puts a subdomain in front of: the first rscKit({ hosts })
 * entry, or a literal metadataBase's, as written - a port kept, for
 * localhost:8000 - with www. taken off. Null when neither names one.
 */
export function siteHostOf(metadataBase: string | URL | null | undefined, hosts: readonly string[]): string | null {
  let host = hosts[0]?.trim().toLowerCase() || null

  if (!host && metadataBase) {
    try {
      host = new URL(String(metadataBase)).host
    } catch {
      host = null
    }
  }

  return host?.replace(/^www\./, '') || null
}

export function samePageUrl(routes: { component: string; segments: RouteSegment[] }[]): string | null {
  const seen = new Map<string, string>()

  for (const route of routes) {
    const key = route.segments
      .map((segment) => (segment.type === 'static' ? `s:${segment.value}` : segment.type))
      .join('/')
    const first = seen.get(key)

    if (first) {
      const url = patternOf(route.segments.filter((segment) => segment.type !== 'host'))

      return (
        `[rsc-kit] ${first} and ${route.component} are both the page at ${url}. ` +
        'A route group - a (name) directory - adds nothing to the url, so the two cannot be told apart. ' +
        'Keep one, or give the other a directory that is part of the url.'
      )
    }

    seen.set(key, route.component)
  }

  return null
}

/**
 * A route.ts at a url a page has, or two route.ts at one. The api route is
 * matched first, so the page was simply never reached - or the second
 * route.ts was not - and the build said nothing, where the manifest's own
 * description of an api route says a url cannot be both.
 */
export function sameApiUrl(
  pages: { component: string; segments: RouteSegment[] }[],
  apis: { name: string; segments: RouteSegment[] }[],
): string | null {
  const key = (segments: RouteSegment[]) =>
    segments.map((segment) => (segment.type === 'static' ? `s:${segment.value}` : segment.type)).join('/')
  const seen = new Map(pages.map((page) => [key(page.segments), page.component]))

  for (const api of apis) {
    const first = seen.get(key(api.segments))

    if (first) {
      return (
        `[rsc-kit] ${first} and ${api.name} both answer ${patternOf(api.segments.filter((segment) => segment.type !== 'host'))}. ` +
        'A url is a page or a route.ts, and only one of each: the route.ts would answer and the other would never be reached. Keep one.'
      )
    }

    seen.set(key(api.segments), api.name)
  }

  return null
}

/**
 * A directory name the router cannot honour: a catch-all with more path
 * after it, which swallowed that path and matched urls it should not have;
 * and an optional catch-all, `[[...name]]`, which was built as a parameter
 * for one segment, named `[...name]`.
 */
export function unroutableSegment(entries: { file: string; segments: RouteSegment[] }[]): string | null {
  for (const { file, segments } of entries) {
    const optional = segments.find((segment) => segment.type !== 'static' && /[[\]]/.test(segment.value))

    if (optional) {
      return (
        `[rsc-kit] ${file} has an optional catch-all directory, [[...name]], which is not supported. ` +
        'A catch-all, [...name], already matches the url with nothing after it - its value is then the empty string.'
      )
    }

    const at = segments.findIndex((segment) => segment.type === 'catchAll')

    if (at !== -1 && at !== segments.length - 1) {
      return (
        `[rsc-kit] ${file} has a directory after its catch-all, [...${segments[at].value}]. ` +
        'A catch-all takes the rest of the url, so nothing can come after it: put the catch-all last.'
      )
    }

    // A parameter is a key of the params object. [__proto__] set its
    // prototype rather than a value, so the page saw none; [constructor] and
    // [prototype] are on every object already, and a layout asking whether
    // one was bound was told yes. And a name given twice keeps only the last
    // segment's value, with nothing to say the first was dropped.
    const names = segments.filter((segment) => segment.type !== 'static').map((segment) => segment.value)
    const reserved = names.find((name) => name === '__proto__' || name === 'constructor' || name === 'prototype')

    if (reserved !== undefined) {
      return `[rsc-kit] ${file} has a directory named [${reserved}], which is a name every JavaScript object already has. Rename it.`
    }

    const twice = names.find((name, i) => names.indexOf(name) !== i)

    if (twice !== undefined) {
      return `[rsc-kit] ${file} names the parameter ${twice} twice, so the url's first ${twice} would be lost. Give each directory its own name.`
    }
  }

  return null
}

/** `/posts/[slug]` — the pattern, in the shape the app writes its links in. */
function patternOf(segments: RouteSegment[]): string {
  if (segments.length === 0) return '/'

  return (
    '/' +
    segments
      .map((segment) =>
        segment.type === 'static'
          ? segment.value
          : segment.type === 'catchAll'
            ? `[...${segment.value}]`
            : `[${segment.value}]`,
      )
      .join('/')
  )
}

/**
 * The app's routes as a union, for `@rsc-kit/core/routes` to derive from.
 *
 * Rewritten every build like the other generated files: a route deleted from
 * the tree has to stop being a valid href, and the only thing that knows is
 * the walk that just happened.
 *
 * Interception patterns are deliberately absent. An interceptor answers a url
 * that some real route already owns — listing it would put the same href in
 * the union twice and imply you could link to a modal.
 */
function renderRouteTypes(manifest: RouteManifest): string {
  const patterns = [...new Set(manifest.routes.map((route) => patternOf(route.segments)))].sort()
  const apis = [...new Set((manifest.apis ?? []).map((route) => patternOf(route.segments)))].sort()

  // Each pattern to the page module that answers it, as a type-only import
  // from the generated file's own directory. SearchExportOf reads the page's
  // `searchParams` export, or undefined when there is none, so nothing here
  // has to look inside the file - the typechecker already has every page
  // open. One line per route, and a page without a schema costs nothing.
  const search = new Map<string, string>()

  for (const route of manifest.routes) {
    const pattern = patternOf(route.segments)

    if (search.has(pattern)) continue

    const target = relative(typesDir, join(sourceDir, route.component)).replace(/\\/g, '/')

    search.set(pattern, target.startsWith('.') ? target : './' + target)
  }

  // Each GET api route to its module, so useEvents can read what an
  // events() route yields off its type - the same type-only import as a
  // page's searchParams. A route that is not events() resolves to unknown.
  const streams = new Map<string, string>()

  for (const api of manifest.apis ?? []) {
    const route = apiRoutes.get(api.name)

    if (!route || route.generated || !api.methods.includes('GET')) continue

    const pattern = patternOf(api.segments)
    const target = relative(typesDir, route.absPath.replace(/\.[cm]?[jt]sx?$/, '')).replace(/\\/g, '/')

    if (!streams.has(pattern)) streams.set(pattern, target.startsWith('.') ? target : './' + target)
  }

  // Section names are read from the source - section('orders', …) - the way
  // generateStaticParams is detected, because this runs before any bundle
  // exists. A name computed at runtime is not seen and revalidate() falls
  // back to refusing it at the renderer, as before.
  const regions = [
    ...new Set([
      ...[...components.values()]
        .filter((c) => SECTION_FILE.test(c.absPath))
        .flatMap((c) =>
          [...readFileSync(c.absPath, 'utf-8').matchAll(/\bsection\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]),
        ),
      ...[...components.keys()].flatMap((name) => {
        const slot = name.split('/').find((part) => part.startsWith('@'))

        return slot ? [slot.slice(1)] : []
      }),
    ]),
  ].sort()

  return [
    '// @generated — do not edit. Written by the RSC build from the route tree.',
    '//',
    '// Turns Link, navigate() and route() into typed apis: an href that no route',
    '// answers stops compiling. Delete this file and they fall back to `string`,',
    '// which is what a project that has not built yet gets.',
    '',
    '// `export {}` is load-bearing: in a file with no import or export,',
    '// `declare module` *replaces* the real module rather than augmenting it,',
    '// and Route and route() vanish from it with no error to explain why.',
    'export {}',
    '',
    "declare module '@rsc-kit/core/routes' {",
    '  interface Register {',
    patterns.length > 0
      ? '    routes:\n' + patterns.map((p) => '      | ' + JSON.stringify(p)).join('\n')
      : '    // No routes found under the source directory.\n    routes: never',
    // The searchParams schema each page exports, read off the module's type.
    // This is what types Link's `search` prop and href() per route.
    '    search: {',
    ...[...search]
      .sort()
      .map(
        ([pattern, target]) =>
          '      ' + JSON.stringify(pattern) + ': SearchExportOf<typeof import(' + JSON.stringify(target) + ')>',
      ),
    '    }',
    '  }',
    // Api routes are a separate union, so Link refuses an api url and apiUrl()
    // refuses a page. Linking to an api route navigates the browser away to a
    // json document, which is the mistake worth catching.
    // The prefixes rscKit({ backendPaths }) named, so a link or a redirect to
    // one of the backend's urls compiles without a cast.
    '  interface RegisterBackend {',
    backendPaths.length > 0
      ? '    paths:\n' + backendPaths.map((p) => '      | ' + backendPathType(p)).join('\n')
      : '    // No backendPaths named.\n    paths: never',
    '  }',
    // Regions: every section('name', …) the build read, and every @slot
    // directory. This is what types revalidate().
    '  interface RegisterRegions {',
    regions.length > 0
      ? '    regions:\n' + regions.map((r) => '      | ' + JSON.stringify(r)).join('\n')
      : '    // No sections or slots found under the source directory.\n    regions: never',
    '  }',
    '  interface RegisterApi {',
    apis.length > 0
      ? '    apis:\n' + apis.map((p) => '      | ' + JSON.stringify(p)).join('\n')
      : '    // No route.ts files found under the source directory.\n    apis: never',
    // What each GET route streams, read off its module. This types useEvents.
    '    events: {',
    ...[...streams]
      .sort()
      .map(
        ([pattern, target]) =>
          '      ' + JSON.stringify(pattern) + ': EventsExportOf<typeof import(' + JSON.stringify(target) + ')>',
      ),
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')
}

/** The generated file that checks each page's props. */
const PAGE_CHECKS = 'rsc-pages.ts'

/**
 * Each page's default export, checked against what the engine calls it with.
 *
 * Without a `searchParams` export a page is handed `Promise<URLSearchParams>`,
 * and one that typed it `Promise<{ error?: string }>` destructured undefined
 * on every request while tsc said nothing - its props were never compared to
 * anything. This file compares them, one line per page, and a page whose
 * props do not accept what it receives fails with a sentence naming it.
 *
 * A `.ts` file because the check has to be one the typechecker reports:
 * `skipLibCheck`, which nearly every app sets, skips every error inside a
 * `.d.ts`, and the same lines in rsc-routes.d.ts were silent. Types only, so
 * nothing imports it and it never reaches a bundle. A JavaScript page is left
 * out: without `allowJs` its import is an error of its own.
 */
function renderPageChecks(manifest: RouteManifest): string {
  const checked = new Map<string, string>()

  for (const route of manifest.routes) {
    const component = components.get(route.component)

    if (!component || checked.has(route.component) || !/\.tsx?$/.test(component.absPath)) continue

    const target = relative(typesDir, component.absPath.replace(/\.tsx?$/, '')).replace(/\\/g, '/')
    const file = relative(projectRoot, component.absPath).replace(/\\/g, '/')
    const names = [...new Set(route.segments.filter((s) => s.type !== 'static').map((s) => s.value))]
    const params = names.length > 0 ? '{ ' + names.map((name) => tsKey(name) + ': string').join('; ') + ' }' : '{}'

    checked.set(
      route.component,
      '  PageAccepted<PageAccepts<typeof import(' +
        JSON.stringify(target.startsWith('.') ? target : './' + target) +
        '), ' +
        (names.length > 0 ? names.map((name) => JSON.stringify(name)).join(' | ') : 'never') +
        ', ' +
        JSON.stringify(file) +
        ', ' +
        JSON.stringify(params) +
        '>>,',
    )
  }

  return [
    '// @generated — do not edit. Written by the RSC build from the route tree.',
    '//',
    "// Each page's props against what the engine renders it with. A page that",
    '// fails here typed its params or searchParams as something it is never',
    '// handed, and would read undefined at runtime.',
    '',
    "import type { PageAccepted, PageAccepts } from '@rsc-kit/core/routes'",
    '',
    checked.size > 0
      ? 'export type Pages = [\n' + [...checked.values()].sort().join('\n') + '\n]'
      : 'export type Pages = []',
    '',
  ].join('\n')
}

/** A property name as TypeScript accepts it. */
const tsKey = (name: string): string => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name))

/**
 * A backend's JSON Schema as a TypeScript type. Named types are written once,
 * in the RscHost namespace, and referred to; anything the schema does not say
 * is unknown rather than any, so a gap is visible where it is used.
 */
function tsOf(schema: JsonSchema | undefined): string {
  if (!schema || Object.keys(schema).length === 0) return 'unknown'

  const ref = schema.$ref

  if (typeof ref === 'string' && ref.startsWith('#/defs/')) return 'RscHost.' + ref.slice(7)

  if (Array.isArray(schema.anyOf)) {
    return [...new Set((schema.anyOf as JsonSchema[]).map(tsOf))].join(' | ')
  }

  // A backed enum: its values, each a literal.
  if (Array.isArray(schema.enum)) {
    return (schema.enum as unknown[]).map((v) => JSON.stringify(v)).join(' | ') || 'never'
  }

  switch (schema.type) {
    case 'string':
      return 'string'
    case 'integer':
    case 'number':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'null':
      return 'null'
    case 'array':
      return 'Array<' + tsOf(schema.items as JsonSchema) + '>'
    case 'object': {
      const properties = schema.properties as Record<string, JsonSchema> | undefined

      if (properties) {
        const required = new Set((schema.required as string[] | undefined) ?? [])
        const fields = Object.entries(properties).map(
          ([name, s]) => tsKey(name) + (required.has(name) ? '' : '?') + ': ' + tsOf(s),
        )

        return '{ ' + fields.join('; ') + (fields.length ? ' }' : '}')
      }

      return 'Record<string, ' + tsOf(schema.additionalProperties as JsonSchema) + '>'
    }
    default:
      return 'unknown'
  }
}

/** A typed function's parameter list: positional, trailing pointers optional, a variadic rest. */
function tsParams(sig: HostSignature): string {
  const optionalFrom = sig.params.length - (sig.optional ?? 0)
  const params = sig.params.map((p, i) => 'arg' + (i + 1) + (i >= optionalFrom ? '?' : '') + ': ' + tsOf(p))

  if (sig.rest) params.push('...rest: Array<' + tsOf(sig.rest) + '>')

  return params.join(', ')
}

/** A parameter's schema with its reference followed, for decoding a form into it. */
function resolveParam(param: JsonSchema | undefined): JsonSchema | null {
  const ref = param?.$ref

  if (typeof ref === 'string' && ref.startsWith('#/defs/')) return hostDefs[ref.slice(7)] ?? null

  return param ?? null
}

/**
 * The parameter a form lands on: the last one that is a struct.
 *
 * A form is one object, and a backend action may take others before it - the
 * team an action is scoped to, bound with `stub.bind(null, team)` - so it is
 * the struct at the end, not the first parameter, that the fields belong to.
 * -1 when no parameter is one, and then a form is not what the action takes.
 */
function formParam(sig: HostSignature | undefined): number {
  const params = sig?.params ?? []

  for (let i = params.length - 1; i >= 0; i--) {
    const schema = resolveParam(params[i])

    if (schema && (schema.type === 'object' || schema.properties)) return i
  }

  return -1
}

/**
 * Every name a struct can be read or refused under, as a TypeScript type: its
 * fields, a nested object's `address.city`, and a list's `items.${number}`.
 * The dotted paths a validation reports, so `error()` is closed to them.
 */
function fieldNames(schema: JsonSchema | null, prefix = '', depth = 3): string[] {
  const properties = (schema?.properties ?? {}) as Record<string, JsonSchema>
  const out: string[] = []

  for (const [key, raw] of Object.entries(properties)) {
    const prop = resolveParam(raw)
    const path = prefix + key

    out.push(path)

    if (depth === 0 || !prop) continue

    if (prop.type === 'array') {
      out.push(path + '.${number}')

      const item = resolveParam(prop.items as JsonSchema | undefined)

      if (item?.properties) out.push(...fieldNames(item, path + '.${number}.', depth - 1))
    } else if (prop.properties) {
      out.push(...fieldNames(prop, path + '.', depth - 1))
    }
  }

  return out
}

/** What a form posted to this action is: FormFields naming the struct's fields, or a plain FormData. */
function formType(sig: HostSignature | undefined): string {
  const index = formParam(sig)
  const names = index < 0 ? [] : fieldNames(resolveParam(sig!.params[index]))

  if (names.length === 0) return 'FormData'

  const literal = (name: string) => (name.includes('${') ? '`' + name + '`' : JSON.stringify(name))

  return 'FormFields<' + [...new Set(names)].map(literal).join(' | ') + '>'
}

/**
 * One class's "use server" module: each host function a plain async call. An
 * __invoke is the default export, and a method JavaScript reserves the name
 * of - delete, new - is declared under another and exported under its own.
 */
function renderHostActions(module: string): string {
  const lines = [HOST_ACTIONS_HEADER, '"use server";', '']
  const exportsOf = hostActions[module] ?? {}
  const taken = new Set(Object.keys(exportsOf))
  const renamed: string[] = []

  // The imports are written last, when it is known which types the stubs
  // name: an unused one fails an app that typechecks with noUnusedLocals.
  const importsAt = lines.length

  for (const [exported, target] of Object.entries(exportsOf)) {
    const sig = hostTypes[target]
    // The default's own name is the module's - send-invite, sendInvite - so a
    // stack trace says which action it was.
    const own =
      exported === 'default'
        ? module
            .split('/')
            .pop()!
            .replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())
        : exported
    const plain = exported !== 'default' && !JS_RESERVED.has(exported)
    let name = own

    if (!plain) {
      while (JS_RESERVED.has(name) || taken.has(name)) name = '_' + name

      taken.add(name)
      renamed.push(name + ' as ' + exported)
    }

    const declare = plain ? 'export async function ' : 'async function '

    // Typed where the backend described it: its own parameters, or the form
    // that posts to it, and what it returns. Untyped otherwise, as before.
    if (sig) {
      // An ActionResult, as an action built on createActionClient() answers -
      // a HostResult, which is one marked as the backend's:
      // the method's value is its data, a refusal its serverError, invalid
      // fields its validationErrors, a redirect its redirected.
      const result = 'Promise<HostResult<' + (sig.result ? tsOf(sig.result) : 'void') + '>>'

      lines.push(declare + name + '(' + tsParams(sig) + '): ' + result + ';')

      // The form overload is last, which is the one `stub.bind(null, team)`
      // reads: bound, it is `(form: FormFields<…>) => …`, so a form's action
      // keeps the struct's field names. Leading parameters are the ones the
      // form does not fill; any after the struct are left to the backend.
      const at = formParam(sig)
      const leading = at > 0 ? sig.params.slice(0, at).map((p, i) => 'arg' + (i + 1) + ': ' + tsOf(p)) : []

      // A plain <form action> takes a function returning void or
      // Promise<void>, and a stub resolves with a result - so one of these was
      // never a form's action, though it is called exactly as React calls one.
      // Also a Promise<void> for that check alone: awaited, the value is still
      // the result. Not `async`: an async function's declared return must be
      // Promise<T> itself, and the intersection is not (TS1064).
      lines.push(
        declare.replace('async ', '') +
          name +
          '(' +
          [...leading, 'form: ' + formType(sig)].join(', ') +
          '): Promise<void> & ' +
          result +
          ';',
      )
    }

    lines.push(declare + name + '(...args: unknown[]) {')
    lines.push(
      '  return await hostAction(' +
        JSON.stringify(hostGlobal) +
        ', ' +
        JSON.stringify(target) +
        ', args, ' +
        JSON.stringify((sig?.params ?? []).map(resolveParam)) +
        ');',
    )
    lines.push('}')
    // Marked with the backend function it calls: the backend declared it
    // guarded or public in rsc-host.json, and the engine reads that from here.
    lines.push('markHostAction(' + name + ', ' + JSON.stringify(target) + ');')
    lines.push('')
  }

  if (renamed.length > 0) lines.push('export { ' + renamed.join(', ') + ' };', '')

  const stubs = lines.slice(importsAt).join('\n')
  // Imported, not exported: what "use server" allows out is functions.
  const imports = ['import { hostAction, markHostAction } from "@rsc-kit/core/internal/form-args";']

  if (stubs.includes('Promise<HostResult<')) imports.push('import type { HostResult } from "@rsc-kit/core/action";')
  if (stubs.includes('form: FormFields<')) imports.push('import type { FormFields } from "@rsc-kit/core/form";')

  lines.splice(importsAt, 0, ...imports, '')

  return lines.join('\n')
}

/**
 * The declaration, and the map that takes the editor past it.
 *
 * A .d.ts.map is how an editor opens the source of a declaration, and nothing
 * in it says the source is TypeScript: each rpc() overload maps to its line in
 * the backend's own file, so going to the definition of the call opens the PHP
 * or Go function rather than this declaration of it. The map alone moves when
 * the backend's lines do, so the declaration does not change under the app's
 * typecheck - or in a diff - because a comment was added in PHP.
 */
function writeHostGlobalTypes(): void {
  const path = join(typesDir, HOST_TYPES_FILE)
  const types = renderHostGlobalTypes()
  const map = hostSourceMap(types, HOST_TYPES_FILE, hostGlobal, (name) => {
    const at = hostSources[name]

    return at && { file: relative(typesDir, resolve(projectRoot, at.file)).replaceAll('\\', '/'), line: at.line }
  })

  if (map === null) {
    rmSync(path + '.map', { force: true })
    writeGenerated(path, types)

    return
  }

  writeGenerated(path + '.map', map)
  writeGenerated(path, types + '//# sourceMappingURL=' + HOST_TYPES_FILE + '.map\n')
}

const HOST_TYPES_FILE = 'rsc-env.d.ts'

/** Ambient declaration for the host global, written beside the app's source. */
function renderHostGlobalTypes(): string {
  return [
    '// @generated — do not edit.',
    '//',
    '// ' + hostGlobal + '() is installed on globalThis by the RSC worker, so it has no',
    '// import to resolve. This declares it for the typechecker; run',
    '// `tsc --noEmit` to catch calls to a host global that no longer exists.',
    '//',
    '// Deliberately not a module — no import/export — so the declaration is',
    '// global to the project without every file having to reference it.',
    '',
    ...renderHostSignatures(),
  ].join('\n')
}

/**
 * The rpc() declaration, as precisely as the backend described itself.
 *
 * A function the backend typed gets its own overload: its parameters, and
 * its result as the default type, so rpc('Orders.recent', 5) is Order[]
 * without a type argument. One it named but did not type takes anything and
 * returns what the caller says. With no list at all, any name.
 */
function renderHostSignatures(): string[] {
  const out: string[] = []
  const typed = Object.keys(hostTypes)
    .filter((name) => !name.startsWith('__rsc.'))
    .sort()

  if (Object.keys(hostDefs).length > 0) {
    out.push("// The backend's own types, from " + HOST_FILE + '.', 'declare namespace RscHost {')

    for (const name of Object.keys(hostDefs).sort()) {
      const schema = hostDefs[name]!

      out.push(
        schema.type === 'object' && schema.properties
          ? '  interface ' + name + ' ' + tsOf(schema)
          : '  type ' + name + ' = ' + tsOf(schema) + ';',
      )
    }

    out.push('}', '')
  }

  for (const name of typed) {
    const sig = hostTypes[name]!
    const params = tsParams(sig)
    const at = hostSources[name]

    // What hovering the call shows. Without the line, which the map has: it
    // moves with every edit above it, and this file would with it.
    if (at) out.push('/** ' + [at.name, at.file].filter(Boolean).join(' in ').replaceAll('*/', '* /') + ' */')

    out.push(
      'declare function ' +
        hostGlobal +
        '<T = ' +
        (sig.result ? tsOf(sig.result) : 'void') +
        '>(name: ' +
        JSON.stringify(name) +
        (params ? ', ' + params : '') +
        '): Promise<T>;',
    )
  }

  // Every function by name, its arguments and its result: what a test's fake
  // backend is typed against (createTestApp({ host })), so a fake cannot
  // answer for a function the backend does not have, or with a value it
  // would never send.
  if (hostFunctions?.length) {
    out.push('interface RscHostFunctions {')

    for (const name of hostFunctions) {
      const sig = hostTypes[name]

      out.push(
        '  ' +
          JSON.stringify(name) +
          ': ' +
          (sig
            ? '{ args: [' + tsParams(sig) + ']; result: ' + (sig.result ? tsOf(sig.result) : 'void') + ' };'
            : '{ args: unknown[]; result: unknown };'),
      )
    }

    out.push('}', '')
  }

  const untyped = hostFunctions?.filter((name) => !hostTypes[name]) ?? null

  if (untyped === null) {
    out.push('declare function ' + hostGlobal + '<T = unknown>(name: string, ...args: unknown[]): Promise<T>;')
  } else if (untyped.length > 0) {
    // The names the backend listed, so a misspelt one fails the typecheck
    // rather than the render.
    out.push(
      '// From ' + HOST_FILE + ', which the backend writes.',
      'type RscHostFunction =',
      ...untyped.map((name, i) => '  | ' + JSON.stringify(name) + (i === untyped.length - 1 ? ';' : '')),
      'declare function ' + hostGlobal + '<T = unknown>(name: RscHostFunction, ...args: unknown[]): Promise<T>;',
    )
  }

  out.push('')

  return out
}

// ── Discovery ────────────────────────────────────────────────────────────────

const ROUTE_FILES = ['page', 'layout', 'loading', 'error', 'not-found', 'default', 'middleware']
/** The methods a route.ts may export. HEAD and OPTIONS are answered for you. */
const API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
/** `orders.section.tsx` — a region of a page that can be refreshed by name. */
const SECTION_FILE = /\.section\.(tsx|jsx|ts|js)$/
/** A share image file: the pages beneath its folder change what they say about themselves. */
const SHARE_IMAGE_FILE = /^(?:opengraph|twitter)-image[-\w]*\.(?:png|svg|jpe?g|webp|gif|avif)$/i

/**
 * Whether a page or a section declares refreshOn. Read from the source, as
 * section names are, because the manifest is written before any bundle exists.
 */
function usesRefreshOn(): boolean {
  for (const component of components.values()) {
    const src = readFileSync(component.absPath, 'utf-8')

    if (
      SECTION_FILE.test(component.absPath) ? /\brefreshOn\b/.test(src) : urlSchemaExports(component.absPath).refreshOn
    )
      return true
  }

  return false
}
const EXTS = ['tsx', 'jsx', 'ts', 'js']

function findRouteFile(dir: string, base: string): string | null {
  for (const ext of EXTS) {
    const p = join(dir, `${base}.${ext}`)
    if (existsSync(p)) return p
  }
  return null
}

function componentName(absPath: string): string {
  const rel = relative(sourceDir, absPath).replace(/\\/g, '/')
  return rel.replace(/\.(tsx|jsx|ts|js)$/, '')
}

/**
 * The identifier a route file is imported as in the generated entries.
 *
 * One-to-one with the path, which the obvious "replace everything odd with an
 * underscore" is not: app/agent-account/page and app/agent/account/page
 * both came out as _c_app_agent_account_page, and the entry declared the
 * same import twice. A slash is an underscore, because that is what every
 * alias reads like; anything else that is not a letter or digit - a hyphen,
 * a dot, the brackets of a param, the parens of a group, an underscore of
 * its own - is its character code, so no two paths share an alias.
 */
export function toAlias(name: string): string {
  return '_c_' + name.replace(/[^a-zA-Z0-9]/g, (char) => (char === '/' ? '_' : '$' + char.charCodeAt(0).toString(16)))
}

const components = new Map<string, Component>()

/**
 * `route.ts` files, by the name a url is matched against.
 *
 * Kept apart from `components` on purpose: these are not React and never enter
 * the render. They are imported by the generated entry and called with a
 * Request, which is why they can export whatever methods they like rather than
 * a default component.
 */
const apiRoutes = new Map<
  string,
  {
    name: string
    absPath: string
    methods: string[]
    /** Synthesised from a convention file beside the root layout - see metadataRoutes. */
    generated?: { kind: MetadataRouteKind | 'openapi'; file: string }
    crossOrigin?: true
    routeName?: string
  }
>()

const OPENAPI_ROUTE_ID = 'virtual:rsc-kit/openapi'

/**
 * /openapi.json, when asked for, registered as an api route at the path the
 * option names. Synthesised like a sitemap: stored by the build, without
 * middleware - a document exists to be read.
 */
function registerOpenApiRoutes(): void {
  if (!openapi) return

  const name = `app${openapi.path.replace(/\/$/, '')}/route`

  if (apiRoutes.has(name)) {
    throw new Error(
      `[rsc-kit] ${openapi.path} is answered by ${apiRoutes.get(name)!.absPath} and by rscKit({ openapi }). Move one.`,
    )
  }

  apiRoutes.set(name, { name, absPath: OPENAPI_ROUTE_ID, methods: ['GET'], generated: { kind: 'openapi', file: '' } })
}

/** The table behind `runCommand` in the server's entry: src/commands, or nothing where they are not built. */
function commandsPlugin(): Plugin {
  return {
    name: 'rsc-kit:commands',
    resolveId(id) {
      if (id === COMMANDS_MODULE_ID || id === BARE_COMMANDS_MODULE_ID) return '\0' + id
    },
    load(id) {
      if (id === '\0' + COMMANDS_MODULE_ID) return commandsModule(buildCommands())
      if (id === '\0' + BARE_COMMANDS_MODULE_ID)
        return bareCommandsModule(buildCommands(), join(packageDir, 'commands'))
    },
  }
}

const FORM_SCHEMAS_ID = 'virtual:rsc-kit/form-schemas'
const FORM_SCHEMA_ID = 'virtual:rsc-kit/form-schema/'

/**
 * The browser's side of `schemas` in rsc-host.json: an index of each action
 * stub with a schema beside a loader for its chunk, and one chunk per
 * function. The index imports the stubs themselves, so in the browser they
 * are the same references a form is handed, and their ids are React's -
 * never computed here. See js/formSchemas.ts.
 */
function formSchemasPlugin(): Plugin {
  return {
    name: 'rsc-kit:form-schemas',
    resolveId(id) {
      if (id === FORM_SCHEMAS_ID || id.startsWith(FORM_SCHEMA_ID)) return '\0' + id
    },
    load(id) {
      if (id === '\0' + FORM_SCHEMAS_ID) {
        const modules = Object.entries(hostActions)
        const imports = modules.map(
          ([module], i) =>
            `import * as __s${i} from ${JSON.stringify(join(sourceDir, HOST_ACTIONS_DIR, module + '.ts'))}`,
        )
        const entries = modules.flatMap(([, exports], i) =>
          Object.entries(exports)
            .filter(([, target]) => hostSchemas[target])
            .map(
              ([name, target]) =>
                `  [__s${i}[${JSON.stringify(name)}], () => import(${JSON.stringify(FORM_SCHEMA_ID + target)})]`,
            ),
        )

        return [...imports, `export const entries = [\n${entries.join(',\n')}\n]`, ''].join('\n')
      }

      if (id.startsWith('\0' + FORM_SCHEMA_ID)) {
        const described = hostSchemas[id.slice(FORM_SCHEMA_ID.length + 1)]

        return `export default ${JSON.stringify(described ?? null)}\n`
      }
    },
  }
}

/** The module behind the synthesised /openapi.json route. */
function openApiPlugin(): Plugin {
  return {
    name: 'rsc-kit:openapi',
    resolveId(id) {
      if (id === OPENAPI_ROUTE_ID) return '\0' + id
    },
    load(id) {
      if (id !== '\0' + OPENAPI_ROUTE_ID || !openapi) return

      // Every route.ts the app wrote, imported so its schemas can describe
      // themselves at request time; the synthesised ones are not an API.
      const routes = [...apiRoutes.values()].filter((r) => !r.generated)
      const guarded = new Set(
        (routeManifest().apis ?? []).filter((api) => api.middleware.length > 0).map((api) => api.name),
      )
      const imports = routes.map((r, i) => `import * as __r${i} from ${JSON.stringify(r.absPath)}`)
      const entries = routes.map(
        (r, i) =>
          `  { pattern: ${JSON.stringify(patternOf(urlSegments(r.name)))}, methods: ${JSON.stringify(r.methods)}, guarded: ${guarded.has(r.name)}, module: __r${i} }`,
      )

      return [
        ...imports,
        `import { openApiResponse } from ${JSON.stringify(join(packageDir, 'openapi'))}`,
        `const routes = [\n${entries.join(',\n')}\n]`,
        `export const GET = () => openApiResponse(routes, ${JSON.stringify(openapi.document)})`,
        '',
      ].join('\n')
    },
  }
}

/** Files beside the root layout served at the root as they are: robots.txt, a hand-written sitemap.xml, humans.txt. */
let rootFiles: string[] = []

/** Shadowed root files already warned about, so a dev restart does not repeat them. */
const saidShadowed = new Set<string>()

const METADATA_ROUTE_ID = 'virtual:rsc-kit/metadata-route/'

/**
 * robots.ts, sitemap.ts, llms.ts beside the root layout, each registered as
 * an api route at the file it stands for. The module the entry imports is
 * synthesised (metadataRoutesPlugin): the app's default export, formatted by
 * the engine, with the root layout's metadataBase for relative urls.
 *
 * Api routes, so nothing else is new: the build stores the ones that read
 * nothing per request and names the ones that do. Without middleware, on
 * purpose - these exist to be read by anyone, and a guard on the root would
 * otherwise 401 the crawler asking for robots.txt.
 */
function registerMetadataRoutes(appDir: string): void {
  rootFiles = existsSync(appDir)
    ? readdirSync(appDir)
        .filter((name) => ROOT_FILES.test(name))
        .sort()
    : []

  for (const kind of Object.keys(METADATA_ROUTES) as MetadataRouteKind[]) {
    const source = ['ts', 'tsx', 'js', 'mjs']
      .map((ext) => join(appDir, `${kind}.${ext}`))
      .find((file) => existsSync(file))

    if (!source) continue

    const { file } = METADATA_ROUTES[kind]

    if (rootFiles.includes(file)) {
      throw new Error(
        `[rsc-kit] app/${basename(source)} and app/${file} both answer /${file}. Keep one: the function, or the file as written.`,
      )
    }

    const name = `app/${file}/route`

    if (apiRoutes.has(name)) {
      throw new Error(`[rsc-kit] app/${basename(source)} and app/${file}/route.ts both answer /${file}. Keep one.`)
    }

    apiRoutes.set(name, {
      name,
      absPath: METADATA_ROUTE_ID + kind,
      methods: ['GET'],
      generated: { kind, file: source },
    })
  }
}

/** The module behind a synthesised metadata route. */
function metadataRoutesPlugin(): Plugin {
  return {
    name: 'rsc-kit:metadata-routes',
    resolveId(id) {
      if (id.startsWith(METADATA_ROUTE_ID)) return '\0' + id
    },
    load(id) {
      if (!id.startsWith('\0' + METADATA_ROUTE_ID)) return

      const kind = id.slice(('\0' + METADATA_ROUTE_ID).length) as MetadataRouteKind
      const route = [...apiRoutes.values()].find((r) => r.generated?.kind === kind)

      if (!route?.generated) return

      const rootLayout = components.get('app/layout')?.absPath ?? null

      return [
        `import produce from ${JSON.stringify(route.generated.file)}`,
        rootLayout ? `import * as __root from ${JSON.stringify(rootLayout)}` : 'const __root = {}',
        `import { metadataResponse } from ${JSON.stringify(join(packageDir, 'metadataRoutes'))}`,
        `export const GET = () => metadataResponse(${JSON.stringify(kind)}, produce, __root.metadata?.metadataBase ?? null)`,
        '',
      ].join('\n')
    },
  }
}

function register(absPath: string): Component {
  const name = componentName(absPath)
  const existing = components.get(name)
  if (existing) return existing
  const c: Component = { name, absPath, alias: toAlias(name) }
  components.set(name, c)
  return c
}

/** Walk app/ collecting page/layout/loading/default/middleware components. */
/**
 * Record a route.ts and the methods it exports.
 *
 * Syntactic, deliberately. A handler assembled at runtime is not found, which
 * errs toward refusing a file whose shape we would be guessing at rather than
 * registering a url that answers 405 to everything.
 */
function registerApiRoute(absPath: string): void {
  const name = componentName(absPath)
  const source = readFileSync(absPath, 'utf-8')
  const methods = API_METHODS.filter((method) =>
    new RegExp(`^\\s*export\\s+(?:async\\s+function|function|const|let|var)\\s+${method}\\b`, 'm').test(source),
  )

  if (methods.length === 0) {
    // `route.ts` is also where a host declares the guards for everything below
    // it — the file predates api routes and is still read that way. One that
    // exports middleware is that file, not an endpoint, and saying so would be
    // telling someone their working config is broken.
    if (/^\s*export\s+(?:const|let|var|function)\s+middleware\b/m.test(source)) return

    throw new Error(
      `[rsc-kit] ${relative(projectRoot, absPath)} exports no request methods.\n` +
        `  Export one named for the method it answers — export function GET(request: Request) — ` +
        `or delete the file. One of: ${API_METHODS.join(', ')}.`,
    )
  }

  apiRoutes.set(name, { name, absPath, methods, ...crossOriginOf(absPath), ...declaredName(absPath) })
}

/**
 * `export const name = 'verification.verify'` in a page or route.ts: the name
 * a host that names its routes calls it by. In the file it names rather than
 * a middleware.ts, because a middleware.ts covers the folders below it and a
 * name belongs to one route.
 *
 * A string literal the build can read, of a route name's characters: a value
 * it cannot read is refused rather than dropped, since dropping it leaves the
 * host's route('verification.verify') pointing nowhere with nothing said.
 */
export function routeNameOf(file: string): { routeName?: string } {
  const declared = exportedConst(file, 'name')

  if (!declared) return {}

  const value = unwrapTypes(declared.init)
  const literal =
    value?.type === 'Literal' && typeof value.value === 'string'
      ? value.value
      : value?.type === 'TemplateLiteral' && value.expressions.length === 0
        ? (value.quasis[0]?.value?.cooked as string | undefined)
        : undefined

  if (literal === undefined || !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(literal)) {
    throw new Error(
      `${file}: export const name must be a route name the build can read, like 'verification.verify'. Found: ${declared.source}`,
    )
  }

  return { routeName: literal }
}

/**
 * The name each page and route.ts declared when the table was last built, by
 * file: an edit that changes one restarts the dev server, which writes the
 * table again. Only adding or removing a file did, so a name added to a page
 * already there was not the host's until the next start.
 */
const declaredRouteNames = new Map<string, string | null>()

function declaredName(file: string): { routeName?: string } {
  const named = routeNameOf(file)

  declaredRouteNames.set(file, named.routeName ?? null)

  return named
}

/** Two routes that declare one name: a host can give it to only one of them. */
export function sameRouteName(routes: { file: string; routeName?: string }[]): string | null {
  const seen = new Map<string, string>()

  for (const { file, routeName } of routes) {
    if (!routeName) continue

    const first = seen.get(routeName)

    if (first)
      return `[rsc-kit] ${first} and ${file} both export const name = '${routeName}'. A route has one name; rename one of them.`

    seen.set(routeName, file)
  }

  return null
}

/**
 * `export const crossOrigin = true` on a route.ts, read from the source as
 * revalidate is. `true` only: anything the build cannot read is refused,
 * since reading it as false would 403 every other site and reading it as true
 * would open a route nobody meant to.
 */
export function crossOriginOf(file: string): { crossOrigin?: true } {
  const declared = exportedConst(file, 'crossOrigin')

  if (!declared) return {}

  const value = unwrapTypes(declared.init)

  if (value?.type !== 'Literal' || typeof value.value !== 'boolean') {
    throw new Error(`${file}: export const crossOrigin must be true or false. Found: ${declared.source}`)
  }

  return value.value ? { crossOrigin: true } : {}
}

/**
 * Whether a middleware.ts is a guard the engine runs, or only names guards
 * the host runs. The engine imports a guard's default export; a file with
 * none - `export const middleware = ['auth']` and nothing else - has nothing
 * to import, and registering it would make the build fail on an export that
 * was never meant to exist.
 */
function isEngineGuard(absPath: string): boolean {
  return /export\s+default\b/.test(readFileSync(absPath, 'utf-8'))
}

function discover(dir: string): void {
  for (const base of ROUTE_FILES) {
    const p = findRouteFile(dir, base)
    if (p && (base !== 'middleware' || isEngineGuard(p))) register(p)
  }

  // route.ts — an api endpoint, colocated with the pages it sits among. Read
  // for its method exports here rather than at request time, so a route that
  // exports nothing callable is a build error instead of a 404 nobody explains.
  const api = findRouteFile(dir, 'route')

  if (api) registerApiRoute(api)

  // Named regions. Registered like any other component so the generated entry
  // imports them — which is what runs section() and puts the name in the
  // registry the server looks up to re-render one on its own.
  for (const entry of readdirSync(dir)) {
    if (SECTION_FILE.test(entry)) register(join(dir, entry))
  }

  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry)
    if (statSync(abs).isDirectory()) discover(abs)
  }
}

/**
 * Which of the two metadata exports a module actually has.
 *
 * Both are read separately because the generated entry names each one it
 * mentions, and naming an export that is not there is a bundler warning on
 * every build — `Import 'generateMetadata' will always be undefined`. Most
 * pages export only the static object, so referencing both meant that warning
 * for almost every route in an app.
 */
/**
 * The root layout's metadataBase, read from the source. Wanted while the
 * manifest is built, before there is a bundle to execute - the same reason
 * generateStaticParams is detected by reading. A `new URL('…')` or a string
 * literal; anything computed is not seen, and rscKit({ hosts }) says it.
 */
/**
 * The app's single-binary step, as its package.json declares it: the script
 * that compiles, and the file its --outfile writes. Read from the app's own
 * script, so a deploy runs what the app runs and never assumes a path. None
 * when the app has no such script - a server it starts with node or bun.
 *
 * compile:binary when the app has one: it compiles the output already there,
 * so a deploy that has just run the build does not run it again inside
 * compile. Otherwise compile, which usually builds first.
 */
function binaryScript(root: string): { name: string; script: string } | undefined {
  try {
    const scripts = (
      JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')) as { scripts?: Record<string, string> }
    ).scripts

    for (const name of ['compile:binary', 'compile']) {
      if (scripts?.[name]) return { name, script: scripts[name] }
    }
  } catch {
    // No package.json, or not one we can read: no compile step.
  }

  return undefined
}

/** The app's compile script, which names the platform a binary is built for. */
function compileScript(root: string): string | undefined {
  return binaryScript(root)?.script
}

export function compileStep(root: string): { compile?: string; binary?: string } {
  const step = binaryScript(root)

  if (!step) return {}

  const outfile = /--outfile[= ]+("[^"]+"|'[^']+'|\S+)/.exec(step.script)?.[1]?.replace(/^["']|["']$/g, '')

  return outfile ? { compile: step.name, binary: outfile } : { compile: step.name }
}

/**
 * A compile script that runs the build before compiling, with no
 * compile:binary beside it: a deploy that runs the build and then the step
 * the marker names builds twice.
 */
export function compileRebuilds(root: string): boolean {
  const step = binaryScript(root)

  return step?.name === 'compile' && /\bvite\s+build\b/.test(step.script)
}

/** The root layout's metadataBase as the loaded app has it, whatever it was computed from. */
async function loadedMetadataBase(
  engine: unknown,
  manifest: import('./manifest.js').RouteManifest,
): Promise<string | null> {
  const resolve = (
    engine as { resolveMetadata?: (c: string, p: object, l: unknown[]) => Promise<Record<string, unknown> | null> }
  ).resolveMetadata
  const root = (manifest.routes as { layouts?: string[] }[]).find((r) => r.layouts?.length)?.layouts?.[0]

  if (!resolve || !root) return null

  try {
    const base = (await resolve(root, {}, []))?.metadataBase

    return base ? String(base) : null
  } catch {
    return null
  }
}

/** Whether the root layout sets a metadataBase at all, literal or not. */
function rootMentionsMetadataBase(appDir: string): boolean {
  const layout = ['layout.tsx', 'layout.jsx', 'layout.ts', 'layout.js']
    .map((name) => join(appDir, name))
    .find((file) => existsSync(file))

  return layout ? /\bmetadataBase\b/.test(readFileSync(layout, 'utf-8')) : false
}

function rootMetadataBase(appDir: string): string | null {
  const layout = ['layout.tsx', 'layout.jsx', 'layout.ts', 'layout.js']
    .map((name) => join(appDir, name))
    .find((file) => existsSync(file))

  if (!layout) return null

  const match = /metadataBase\s*:\s*(?:new\s+URL\(\s*)?["'`](https?:\/\/[^"'`]+)["'`]/.exec(
    readFileSync(layout, 'utf-8'),
  )

  return match ? match[1] : null
}

/**
 * The values a file exports by name, in any of the ways TypeScript spells it:
 * a function, a const - which is how the metadata guide writes
 * `generateMetadata: GenerateMetadata` - or a list, `export { x as name }` or
 * `export { name } from`. Only the function form was read once, and a page
 * exporting the guide's own const was titled by its layout, silently.
 *
 * Parsed, not matched: a comment saying "export const viewport changes it" -
 * the one every new app's root layout carried - read as an export, and the
 * entry's import of it was a bundler warning on every build.
 */
function exportedNames(file: string): Set<string> {
  const names = new Set<string>()

  for (const node of topLevel(file).body) {
    if (node.type !== 'ExportNamedDeclaration' || node.exportKind === 'type') continue

    for (const specifier of (node.specifiers ?? []) as AstNode[]) {
      if (specifier.exportKind !== 'type') names.add(specifier.exported.name ?? specifier.exported.value)
    }

    const declaration = node.declaration as AstNode | null

    if (!declaration || declaration.declare) continue

    if (declaration.type === 'FunctionDeclaration') names.add(declaration.id.name)

    if (declaration.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations as AstNode[]) {
        if (declarator.id?.type === 'Identifier') names.add(declarator.id.name)
      }
    }
  }

  return names
}

function metadataExports(absPath: string): {
  static: boolean
  generate: boolean
  viewport: boolean
  /** Whether the file renders these itself, so the engine's defaults stand down. */
  writes: { charset: boolean; viewport: boolean }
} {
  const src = readFileSync(absPath, 'utf-8')
  const names = exportedNames(absPath)

  return {
    static: names.has('metadata'),
    generate: names.has('generateMetadata'),
    viewport: names.has('viewport'),
    writes: {
      charset: /\bcharSet\s*=/.test(src),
      viewport: /name\s*=\s*["']viewport["']/.test(src),
    },
  }
}

/**
 * Which urls exist for a parameterised route.
 *
 * The one thing about a route the build cannot work out for itself: only the
 * app knows its slugs. Everything else about whether a page can be frozen is
 * observed by rendering it — a page that suspends past the shell budget, or
 * reaches for the host, says so by doing it. This is asked rather than
 * inferred because there is nothing to infer it from.
 */
/**
 * How long a shared cache may keep a page: the smallest
 * `export const revalidate` across its layouts and the page. Read from the
 * source, as generateStaticParams is. A number literal only - a value the
 * build cannot read is refused rather than taken as "no cache", which would
 * look like a page that was kept and was not.
 */
export function revalidateOf(files: string[]): { revalidate?: number } {
  let smallest: number | undefined

  for (const file of files) {
    const declared = exportedConst(file, 'revalidate')

    if (!declared) continue

    const value = unwrapTypes(declared.init)

    if (
      value?.type !== 'Literal' ||
      typeof value.value !== 'number' ||
      !Number.isInteger(value.value) ||
      value.value < 0
    ) {
      throw new Error(
        `${file}: export const revalidate must be a number of seconds the build can read, like 60. Found: ${declared.source}`,
      )
    }

    smallest = Math.min(smallest ?? Infinity, value.value)
  }

  return smallest ? { revalidate: smallest } : {}
}

/**
 * `export const prerender = false` across a page's layouts and the page: a
 * revalidate page the build does not render, rendered on its first visit
 * instead. Any false wins, as the smallest revalidate does. A boolean literal
 * only, and only on a route with a revalidate in its chain - a page rendered
 * per request is never stored by the build, so false there opts out of
 * nothing, and the way to say a page is per request is `await connection()`.
 */
export function prerenderOf(files: string[]): { prerender?: false } {
  let off: string | null = null

  for (const file of files) {
    const declared = exportedConst(file, 'prerender')

    if (!declared) continue

    const value = unwrapTypes(declared.init)

    if (value?.type !== 'Literal' || typeof value.value !== 'boolean') {
      throw new Error(
        `${file}: export const prerender must be true or false, as a literal the build can read. Found: ${declared.source}`,
      )
    }

    if (value.value === false) off ??= file
  }

  if (off === null) return {}

  if (!revalidateOf(files).revalidate) {
    throw new Error(
      `${off}: export const prerender = false is for a page that exports revalidate, which the build renders ahead of its first visit. ` +
        'This page has no revalidate, so the build stores it only when it reads nothing of the request. ' +
        'To render it per request, put `await connection()` in it.',
    )
  }

  return { prerender: false }
}

type AstNode = { type: string; start: number; end: number; [key: string]: any }

/**
 * A module's top-level statements, parsed - not its text. A regex over the
 * source matched `export const revalidate = 60` written as prose in a page's
 * JSX, in a comment, in a string, and failed the build on a page that
 * declared nothing.
 */
function topLevel(file: string): { body: AstNode[]; src: string } {
  const src = readFileSync(file, 'utf-8')
  const ext = file.slice(file.lastIndexOf('.') + 1)
  const lang = ext === 'tsx' || ext === 'ts' || ext === 'jsx' ? ext : ext === 'mts' ? 'ts' : 'js'

  return { body: (parseAst(src, { lang } as never) as unknown as { body: AstNode[] }).body, src }
}

function exportedDeclarations(body: AstNode[]): AstNode[] {
  return body
    .filter((node) => node.type === 'ExportNamedDeclaration' && node.declaration)
    .map((node) => node.declaration)
}

/** `export const <name> = …`: its initialiser, and the text of it for a message. */
function exportedConst(file: string, name: string): { init: AstNode | null; source: string } | null {
  const { body, src } = topLevel(file)

  for (const declaration of exportedDeclarations(body)) {
    if (declaration.type !== 'VariableDeclaration') continue

    for (const declarator of declaration.declarations as AstNode[]) {
      if (declarator.id?.type === 'Identifier' && declarator.id.name === name) {
        const init = (declarator.init as AstNode | null) ?? null

        return { init, source: init ? src.slice(init.start, init.end) : 'nothing' }
      }
    }
  }

  return null
}

/** `60 as const`, `60 satisfies number`, `(60)`: the value under them. */
function unwrapTypes(node: AstNode | null): AstNode | null {
  while (
    node &&
    ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression'].includes(node.type)
  ) {
    node = node.expression as AstNode
  }

  return node
}

/**
 * Whether the build is told every value a route's params take: by its page's
 * generateStaticParams, or by layouts above it whose own segments cover every
 * param the route has. A layout lists the values of its own segments, as in
 * Next, so app/[locale]/layout.tsx returning the locales lists them for every
 * page beneath it, and a page no deeper than that needs no list of its own.
 */
export function listsItsUrls(page: string, layouts: string[], absPath: (name: string) => string): boolean {
  if (hasStaticParams(absPath(page))) return true

  const listed = new Set(
    layouts
      .filter((layout) => hasStaticParams(absPath(layout)))
      .flatMap((layout) =>
        urlSegments(layout)
          .filter((s) => s.type !== 'static')
          .map((s) => s.value),
      ),
  )
  const params = urlSegments(page).filter((s) => s.type !== 'static')

  return listed.size > 0 && params.every((s) => listed.has(s.value))
}

function hasStaticParams(absPath: string): boolean {
  return exportedDeclarations(topLevel(absPath).body).some((declaration) =>
    declaration.type === 'FunctionDeclaration'
      ? declaration.id?.name === 'generateStaticParams'
      : declaration.type === 'VariableDeclaration' &&
        (declaration.declarations as AstNode[]).some(
          (d) => d.id?.type === 'Identifier' && d.id.name === 'generateStaticParams',
        ),
  )
}

/**
 * Which url schemas a page exports.
 *
 * Read from the source rather than by importing the module, the same way
 * metadata and generateStaticParams are: this runs while the graph is being
 * generated, and importing a page here would pull the app's whole server tree
 * into the plugin.
 *
 * `const` only. A schema is a value — `export function params` would be a
 * function, which no Standard Schema is, so matching it would generate an
 * import for something that can never validate.
 */
function urlSchemaExports(absPath: string): {
  params: boolean
  searchParams: boolean
  refreshOn: boolean
} {
  const src = readFileSync(absPath, 'utf-8')

  return {
    params: /export\s+const\s+params\s*[=:]/.test(src),
    searchParams: /export\s+const\s+searchParams\s*[=:]/.test(src),
    // What the page itself refreshes on, beside its url schemas: a change to
    // one of its names refreshes the page, as refresh('page') does.
    //
    // Every way of exporting it, not one: `export const`, `export function`,
    // and a list - `export { refreshOn }`, `export { names as refreshOn }`,
    // `export { refreshOn } from './names'`. A pattern for one silently did
    // nothing for the others. `export * from` cannot be read without
    // following the import; name it in a list instead.
    refreshOn:
      /export\s+(const|let|function|async\s+function)\s+refreshOn\b/.test(src) ||
      /export\s*(type\s+)?\{[^}]*\brefreshOn\b[^}]*\}/.test(src),
  }
}

// ── Codegen ──────────────────────────────────────────────────────────────────

/**
 * The dev fall-through, emitted only when there is a backend to hand a url to.
 *
 * A JavaScript host has no backend — it IS the backend — so its entry should
 * not carry this code, its constants, or the branch that tests them. Nothing
 * generated is cheaper than something generated that returns early, and it
 * keeps every backend-shaped idea out of a runtime that has no backend.
 */
const FALLBACK_CONSTS = `const FALLBACK_DEFAULT = __ORIGIN__

// Where a url nothing here owns is handed on, read per request from the
// environment this server runs in - RSC_BACKEND, or APP_URL beside a
// host-call secret, exactly as host calls find their backend - so a build
// carries no address and one binary runs against whichever backend its
// deployment names. FALLBACK_DEFAULT is the development server's, or an
// explicit rscKit({ devFallback }); a build never fills it from its own env.
function fallbackOrigin(): string {
  const env = (typeof process === 'undefined' ? {} : process.env) as Record<string, string | undefined>

  return env.RSC_BACKEND || (env.RSC_HOST_CALL_SECRET ? env.APP_URL : '') || FALLBACK_DEFAULT
}
const FALLBACK_MARKER = 'x-rsc-renderer-fallback'
const PROXIED_MARKER = 'x-rsc-proxied-by-backend'

// RSC_BACKEND_HEADERS, read once at startup: on every url handed to the
// backend, as on every host call, and on nothing sent anywhere else. Malformed
// stops the server here rather than sending requests without them.
const BACKEND_HEADERS = backendHeaders(typeof process === 'undefined' ? undefined : process.env.RSC_BACKEND_HEADERS)
`

/**
 * The render badge's server half (devRenders.ts), in the rsc entry `vite dev`
 * writes and in no other: each page render is observed, and the badge's
 * question answered. Behind import.meta.env.DEV as well, since under Nitro
 * this file is the production entry too.
 */
function devOverlayServed(): string {
  if (!devServer || !devOverlay) return ''

  return `    if (import.meta.env.DEV) {
      devRenders ??= await import(${JSON.stringify(join(packageDir, 'devRenders'))})

      return await devRenders.observeRender(request, serve, manifest)
    }

`
}

/** Each backend call a dev render makes, for the badge: `rpc("Shared.user")`. */
function devOverlayCall(): string {
  if (!devServer || !devOverlay) return ''

  return `    if (import.meta.env.DEV) devRenders?.noteCall(hostCallName(args))

`
}

/**
 * The urls the app said belong to the backend, tested before any page is
 * matched. Emitted in both variants: a test's stand-in backend is reached by
 * the same prefixes as the real one.
 */
function backendPathConsts(): string {
  return `const BACKEND_PATHS: RegExp[] = ${JSON.stringify(backendPaths.map(backendPathSource))}.map((source) => new RegExp(source))

// A prefix at a segment boundary: '/auth' is '/auth' and what is under it, not
// '/authors'. '[name]' in one is any single segment.
function onBackendPath(pathname: string): boolean {
  return BACKEND_PATHS.some((prefix) => prefix.test(pathname))
}

// The backend's host-call endpoint, which only this server calls - straight to
// the backend, never through here. A browser asking for it here was handed on
// like any url nothing owns, so the secret was all that stood in front of it.
// Spelled any way a backend's router would resolve to it - see asksForHostCall().
function isHostCallPath(pathname: string): boolean {
  return asksForHostCall(pathname, hostCallPath(typeof process === 'undefined' ? {} : process.env, ${JSON.stringify(hostCallOptions?.path ?? '')}))
}
`
}

/** With no backend configured: this app's not-found page, or a test's backend. */
const NO_FALLBACK_BODY = `  if (isHostCallPath(new URL(request.url).pathname)) return await notFound(request)

  // The app named this prefix as the backend's: no page is asked about it, so one
  // that matches (a dynamic root route) cannot answer for it.
  const toBackend = onBackendPath(new URL(request.url).pathname)
  const answer = toBackend ? null : await devHandler(request)

  if (answer) return answer

  if (backendForward && (toBackend || !pageSaidNotFound(request))) return await backendForward(request)

  return await notFound(request)
`

const FALLBACK_BODY = `  const FALLBACK_ORIGIN = fallbackOrigin()

  if (isHostCallPath(new URL(request.url).pathname)) return await notFound(request)

  // The app named this prefix as the backend's (rscKit({ backendPaths })): no
  // page is asked about it. A dynamic root route such as [team]/[app] matches
  // /gitlab/connect, renders, says notFound() - and a page that said that is not
  // forwarded, so the backend's own route was the not-found page.
  const toBackend = onBackendPath(new URL(request.url).pathname)
  const answer = toBackend ? null : await devHandler(request)

  if (answer) return answer

  // A page of this app said there is nothing here - notFound() in it or in
  // its guard, or a backend's 404. That is this app's not-found.tsx, not a
  // url for the backend: forwarded, the backend answered with its own 404
  // and the app's never showed.
  if (!toBackend && pageSaidNotFound(request)) return await notFound(request)

  // Nothing here owns this url. In development the backend usually does — a
  // Blade page, /login, a webhook, an uploaded file under /storage — so the
  // request is handed on rather than refused, and this origin is the whole
  // application instead of the RSC half of it.
  //
  // FALLBACK_MARKER is what stops this looping. The backend's own fallback
  // forwards what it cannot route BACK to this server, so without a marker a
  // url neither side owns would bounce between them until something gave out.
  // Seeing it, the backend answers 404 itself.
  // Came from the backend's own proxy, so it has already been through that
  // route table and the answer there was no. Sending it back asks the same
  // question a second time.
  // No backend named where this server runs: this app's own not-found, as
  // an app without a backend answers - or a test's stand-in backend.
  if (!FALLBACK_ORIGIN) {
    if (backendForward) return await backendForward(request)

    return await notFound(request)
  }

  if (request.headers.has(PROXIED_MARKER)) {
    return new Response('Not found', { status: 404 })
  }

  // Built from the origin rather than by assigning onto a copy of this url.
  // The URL host setter keeps whatever port is already there when the value it
  // is given has none, so a portless backend — every Herd or Valet site —
  // would inherit the dev server's own port and this server would call itself.
  const here = new URL(request.url)
  const target = backendTarget(FALLBACK_ORIGIN, here)

  // A path cannot name another host - see backendTarget().
  if (!target) return await notFound(request)

  const headers = new Headers(request.headers)

  // The visitor's X-RSC- headers are dropped: the ones the backend reads
  // from here are set below, by this server - see withoutProtocolHeaders().
  withoutProtocolHeaders(headers)

  // Never forwarded: a vhost server routes on it, so telling Herd the host is
  // localhost:5173 means it has no such site and answers 404. fetch sets it
  // from the target instead.
  headers.delete('host')
  headers.set(FALLBACK_MARKER, '1')

  // Set over whatever the visitor sent under the same name: the value is the
  // deployment's, never the browser's.
  for (const [name, value] of Object.entries(BACKEND_HEADERS)) headers.set(name, value)

  // What the browser actually asked for. Without these the backend generates
  // absolute urls — url(), route(), redirects, form actions — against its own
  // origin rather than this one, and a redirect walks the browser off this
  // server onto the backend.
  //
  // They only take effect if the backend trusts this proxy: Laravel needs the
  // renderer's address in trustProxies. Sent regardless, because a header an
  // untrusting backend ignores costs nothing, and the alternative is that
  // there is no way to get it right at all.
  headers.set('x-forwarded-host', here.host)
  headers.set('x-forwarded-proto', here.protocol.replace(':', ''))

  // And never the visitor's own. The backend trusts this proxy, so an
  // X-Forwarded-For the browser wrote would be read as the client address -
  // a visitor choosing their own IP for a throttle on /login. The chain is
  // replaced by the one address the renderer itself derived - the peer, or
  // the hop RSC_TRUST_FORWARDED says a proxy of this deployment appended -
  // so the backend reads the same visitor here as in X-Rsc-Client-Ip.
  for (const name of ['x-forwarded-for', 'forwarded', 'x-real-ip', 'x-client-ip', 'x-forwarded-port', 'x-forwarded-prefix']) {
    headers.delete(name)
  }

  const visitor = clientAddress(request)

  if (visitor !== null) headers.set('x-forwarded-for', visitor)

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'

  // A test's backend: the same request, answered in-process.
  if (backendForward) {
    return await backendForward(
      new Request(target, {
        method: request.method,
        headers,
        body: hasBody ? request.body : undefined,
        ...(hasBody ? { duplex: 'half' } : {}),
      } as RequestInit),
    )
  }

  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      // A redirect is the backend's answer and belongs to the browser.
      // Following it here would return the destination's body under this url.
      redirect: 'manual',
      ...(hasBody ? { duplex: 'half' } : {}),
    } as RequestInit)
  } catch (error) {
    return new Response(
      // The cause, not just the wrapper: fetch reports every network failure
      // as the same 'TypeError: fetch failed', and the refused address
      // underneath it is the whole of the diagnosis.
      'The backend at ' + FALLBACK_ORIGIN + ' is not answering: ' +
        String((error as { cause?: unknown }).cause ?? error),
      { status: 502 },
    )
  }
`

/**
 * Wire host calls when Nitro is the server.
 *
 * Every other arrangement installs this from outside: the dev server does it in
 * configureServer, and a generated server.ts passes hostCalls to
 * createRscHandler. Under Nitro there is no such file — this module IS the
 * server — so an rpc() page renders its loading fallback forever and the
 * backend never hears from it. Silent, which is the worst kind.
 *
 * Read at request time rather than at build time: the endpoint belongs to the
 * deployment, and baking it in would mean rebuilding to change where the
 * backend is.
 */
/**
 * What a generated server.ts passes, for the arrangement that has no server.ts.
 *
 * props: a page reading `params` gets its url params from the engine, and the
 * query string is merged in here — `params.q` should mean the same thing
 * whether it arrived in the path or after the ?. Only the Laravel template
 * passed this before, so the other hosts quietly did not have it.
 *
 * version: the client compares it on every navigation and falls back to a full
 * load when it changes. Without one, a browser keeps talking to a deployment
 * that is gone — worst behind a CDN, where the shell it holds may already be
 * older than the payloads it asks for.
 */
/**
 * Where frozen pages live inside `.output/server`, written by the build and
 * found by the generated entry. One constant because the two halves are in
 * different processes — a name written down twice is a name that drifts, and
 * the failure is silent: the server finds no directory, decides nothing was
 * frozen, and renders every page live exactly as it did before.
 */
const NITRO_STATIC_DIR = 'rsc-static'

/**
 * Serve what the build froze.
 *
 * `import.meta.env.PROD` rather than an unconditional reader: in development
 * there is no build output to serve, and a stale one would be worse than none.
 * Vite replaces it with a literal, so the dev bundle keeps no reference to it.
 */
const NITRO_PRERENDERED = `    prerendered: import.meta.env.PROD
      ? prerenderedBeside(import.meta.url, ${JSON.stringify(NITRO_STATIC_DIR)})
      : undefined,
`

const NITRO_HANDLER_OPTIONS = `    props: queryAndParams,
    // A built server keeps revalidate pages itself; the dev server renders
    // every request, so an edit is never hidden behind a kept page.
    pageCache: import.meta.env.PROD,
    // A built server gzips what it answers, where the runtime can; the dev
    // server answers raw, which is what a person reading a response wants.
    compress: import.meta.env.PROD,
`

const NITRO_HOST_CALLS = `
let hostInstalled = false

function installHostCallsOnce(): void {
  if (hostInstalled) return
  hostInstalled = true

  // One installed already - a test's, through createTestApp({ host }) - is
  // the host. Replacing it with the backend in .env would send the test's
  // calls to a server that may not be running.
  if (currentHost) return

  // Both an address and a secret, or neither - decided where the dev server
  // decides it. The path is the config's when it named one: the address and
  // the secret are the deployment's and are never built in.
  const backend = backendFromEnv(process.env, { path: __HOST_CALL_PATH__ })

  if (!backend) return

  installHostFn(httpHostCalls({ endpoint: backend.endpoint, secret: backend.secret, headers: backendHeaders(process.env.RSC_BACKEND_HEADERS) }))
}

`
/**
 * The app's process bootstrap, if it has one: `instrumentation.ts` beside
 * `app/`, the name Next uses so a reader arriving from there knows what it
 * is.
 *
 * Two things make it a framework concern rather than an import the app
 * adds. Module evaluation order: a page that configures a shared package at
 * import time runs before any module the app could put first, and only the
 * generated entry can import something before the pages. And "before the
 * first request": an async `register()` — connecting, validating env — has
 * to be awaited by every entry point a host or a prerender can call, which
 * is a list the app cannot see.
 */
type InstrumentationFile = {
  file: string
  hasRegister: boolean
  hasShutdown: boolean
  hasOnRequest?: boolean
  hasOnRequestHeaders?: boolean
}

function instrumentationFile(): InstrumentationFile | null {
  for (const ext of ['ts', 'tsx', 'mts', 'js', 'mjs']) {
    const file = join(sourceDir, `instrumentation.${ext}`)

    if (!existsSync(file)) continue

    // Every part is optional: a file of imports is a bootstrap, a file with
    // register() or shutdown() has hooks. The entry must only name one when it
    // exists - a namespace import's missing member is a bundler warning on
    // every build (IMPORT_IS_UNDEFINED), which is the app being told off for
    // a file written exactly as documented.
    const names = exportedNames(file)

    return {
      file,
      hasRegister: names.has('register'),
      hasShutdown: names.has('shutdown'),
      hasOnRequest: names.has('onRequest'),
      hasOnRequestHeaders: names.has('onRequestHeaders'),
    }
  }

  return null
}

/**
 * The browser's counterpart: `instrumentation-client.ts` beside `app/`, the
 * name Next gives it. Imported by the browser entry before anything else,
 * so its top-level code - an error tracker's init, an analytics snippet -
 * runs before the page hydrates. Its `onError`, if it has one, is handed
 * every error React handled at the root, which nothing else hears of: see
 * keptError.ts.
 */
export function clientInstrumentationImport(dir: string): string {
  for (const ext of ['ts', 'tsx', 'mts', 'js', 'mjs']) {
    const file = join(dir, `instrumentation-client.${ext}`)

    if (!existsSync(file)) continue

    const from = JSON.stringify(file)

    // Named only when it is there: a missing member of a namespace import
    // is a bundler warning on every build (see instrumentationImport).
    return exportedNames(file).has('onError')
      ? `import { onError as __onError } from ${from}\n` + `globalThis.__rscOnError = __onError\n`
      : `import ${from}\n`
  }

  return ''
}

/**
 * How the generated entry imports instrumentation.ts, as `__instrumentation`.
 *
 * The entry reads both hooks, and a file may export either, both or neither.
 * Only the ones it exports are named: read off a namespace import, a hook the
 * file does not have is a bundler warning on every build (IMPORT_IS_UNDEFINED,
 * "Import `shutdown` will always be undefined") - the app told off for a file
 * written exactly as documented. The rest are simply absent from the object.
 */
export function instrumentationImport(instrumentation: InstrumentationFile | null): string {
  const type =
    '{ register?: () => unknown; shutdown?: () => unknown; onRequest?: (served: never) => unknown; onRequestHeaders?: readonly string[] }'

  if (!instrumentation) return `const __instrumentation: ${type} = {}`

  const hooks = [
    ...(instrumentation.hasRegister ? ['register'] : []),
    ...(instrumentation.hasShutdown ? ['shutdown'] : []),
    ...(instrumentation.hasOnRequest ? ['onRequest'] : []),
    ...(instrumentation.hasOnRequestHeaders ? ['onRequestHeaders'] : []),
  ]
  const from = JSON.stringify(instrumentation.file)

  // No hooks: still imported, first, for what its import does.
  if (hooks.length === 0) return `import ${from}\nconst __instrumentation: ${type} = {}`

  return (
    `import { ${hooks.map((hook) => `${hook} as __instrumentation_${hook}`).join(', ')} } from ${from}\n` +
    `const __instrumentation: ${type} = { ${hooks.map((hook) => `${hook}: __instrumentation_${hook}`).join(', ')} }`
  )
}

function generateEntryRsc(fallbackOrigin: string | false = '', withCommands = false): string {
  const instrumentation = instrumentationFile()
  // Every 404 page the app has, and the layouts each renders inside. Computed
  // here rather than looked up at runtime: not-found is not a route, so the
  // manifest has no entry to read its chain from. Which one answers is decided
  // per request: the nearest above the route that said notFound(), and for a
  // url no route owns, the one at the root.
  const notFoundFiles = [...components.keys()].filter((name) => name.endsWith('/not-found') && !name.includes('/@'))
  const notFoundLayouts: Record<string, string[]> = {}

  for (const file of notFoundFiles) {
    notFoundLayouts[file] = [...components.keys()]
      .filter((name) => name.endsWith('/layout') && file.startsWith(name.slice(0, -'layout'.length)))
      .sort((a, b) => a.length - b.length)
  }

  // The root is `app/not-found`: two segments. A nested one alone does not
  // answer a url nothing owns - it belongs to the routes beneath it.
  const rootNotFound = notFoundFiles.find((name) => name.split('/').length === 2) ?? null

  const imports: string[] = []
  const mapEntries: string[] = []
  const metaEntries: string[] = []
  const paramEntries: string[] = []
  const schemaEntries: string[] = []
  const apiEntries: string[] = []

  // Namespace imports: a route.ts exports one function per method, and which
  // ones it exports is the thing the dispatcher needs.
  for (const [index, route] of [...apiRoutes.values()].entries()) {
    imports.push(`import * as __api${index} from ${JSON.stringify(route.absPath)}`)
    apiEntries.push(`  ${JSON.stringify(route.name)}: __api${index},`)
  }

  for (const c of components.values()) {
    imports.push(`import ${c.alias} from ${JSON.stringify(c.absPath)}`)
    mapEntries.push(`  ${JSON.stringify(c.name)}: ${c.alias},`)

    const meta = metadataExports(c.absPath)

    if (meta.static || meta.generate || meta.viewport || meta.writes.charset || meta.writes.viewport) {
      if (meta.static || meta.generate || meta.viewport) {
        imports.push(`import * as ${c.alias}_meta from ${JSON.stringify(c.absPath)}`)
      }

      const fields = [
        meta.static ? `static: ${c.alias}_meta.metadata` : null,
        meta.generate ? `generate: ${c.alias}_meta.generateMetadata` : null,
        meta.viewport ? `viewport: ${c.alias}_meta.viewport` : null,
        meta.writes.charset || meta.writes.viewport ? `writes: ${JSON.stringify(meta.writes)}` : null,
      ].filter(Boolean)

      metaEntries.push(`  ${JSON.stringify(c.name)}: { ${fields.join(', ')} },`)
    }

    if (hasStaticParams(c.absPath)) {
      // The namespace import may already be in place for metadata; a second
      // one of the same module is the same binding, so this is safe to repeat.
      imports.push(`import * as ${c.alias}_params from ${JSON.stringify(c.absPath)}`)
      paramEntries.push(`  ${JSON.stringify(c.name)}: ${c.alias}_params.generateStaticParams,`)
    }

    const urlSchemas = urlSchemaExports(c.absPath)

    if (urlSchemas.params || urlSchemas.searchParams || urlSchemas.refreshOn) {
      imports.push(`import * as ${c.alias}_schema from ${JSON.stringify(c.absPath)}`)

      const fields = [
        urlSchemas.params ? `params: ${c.alias}_schema.params` : null,
        urlSchemas.searchParams ? `searchParams: ${c.alias}_schema.searchParams` : null,
        urlSchemas.refreshOn ? `refreshOn: ${c.alias}_schema.refreshOn` : null,
      ].filter(Boolean)

      schemaEntries.push(`  ${JSON.stringify(c.name)}: { ${fields.join(', ')} },`)
    }
  }

  // The engine's own modules are named without an extension: this plugin runs
  // from src/ in its own repo and from dist/ once published, and Vite resolves
  // either. Naming .tsx here builds fine from source and fails after publish.
  return `// GENERATED by rscKit() — do not edit.
${
  // First, before any page: an import's side effects run in import order,
  // and a package configured here has to be configured before a page module
  // that reads it at evaluation time.
  instrumentationImport(instrumentation)
}
import { SegmentBoundary } from ${JSON.stringify(join(packageDir, 'js/SegmentBoundary'))}
import { LoadingBoundary } from ${JSON.stringify(join(packageDir, 'js/LoadingBoundary'))}
import { DocumentTitle } from ${JSON.stringify(join(packageDir, 'js/DocumentTitle'))}
import { depthOf, fileWins, folderOf, nearestShareImage } from ${JSON.stringify(join(packageDir, 'shareImages'))}
import { againstBase, metadataBaseOf } from ${JSON.stringify(join(packageDir, 'metadataBase'))}
import { SlotBoundary } from ${JSON.stringify(join(packageDir, 'js/SlotBoundary'))}
import { RouteErrorBoundary } from ${JSON.stringify(join(packageDir, 'js/RouteErrorBoundary'))}
import __rsc_assets from 'virtual:vite-rsc/assets-manifest'
// The SSR entry, imported once in a build. Each render asked for it again,
// and an import() of a module already loaded is still a lookup and a promise
// on every request. Asked each time in development, where the module runner
// hands back the edited module.
let __rsc_ssr: any
async function ssrEntry(): Promise<any> {
  if (import.meta.env.DEV) return await (import.meta as any).viteRsc.loadModule('ssr', 'index')

  return (__rsc_ssr ??= await (import.meta as any).viteRsc.loadModule('ssr', 'index'))
}
${
  // The backend's actions, so defineBlueprint({ actions: { create: contact.send } }) can tell
  // which backend function a stub calls: the stub is the key, by identity.
  Object.keys(hostActions)
    .map(
      (module, i) =>
        `import * as __rsc_host_actions_${i} from ${JSON.stringify(join(sourceDir, HOST_ACTIONS_DIR, module + '.ts'))}\n`,
    )
    .join('')
}import { isSharedSection, sectionComponent } from ${JSON.stringify(join(packageDir, 'js/section'))}
import { shareRender } from ${JSON.stringify(join(packageDir, 'sharedRenders'))}
import { PathnameProvider } from ${JSON.stringify(join(packageDir, 'js/PathnameProvider'))}
import { DefaultRouteError } from ${JSON.stringify(join(packageDir, 'js/DefaultRouteError'))}
import { clientAddress, guardsPassed, markAction, noteNotFoundRow, noteRenderFailure, postedFrom, renderAsNobody, renderedAsNobody, deliveringToCrawler, requestPageUrl, requestSearch, searchParams as requestSearchParams, withRequest, withUrl } from ${JSON.stringify(join(packageDir, 'request'))}
import { parseParams, parseSearchParams, parseBody, isSearchParamsError, isBodyError, refuseMalformedJson } from ${JSON.stringify(join(packageDir, 'routeSchema'))}
import { notFoundDigest, isNotFoundSignal, recordNotFound } from ${JSON.stringify(join(packageDir, 'notFound'))}
import { noteRequestRead, notePageProps, urlOf } from ${JSON.stringify(join(packageDir, 'request'))}
import { redirectDigest } from ${JSON.stringify(join(packageDir, 'redirectDigest'))}
import { cancelledByConsumer } from ${JSON.stringify(join(packageDir, 'js/fallbackReport'))}
import { withoutPayloadKey } from ${JSON.stringify(join(packageDir, 'js/payloadKey'))}
import { cachingOf, finishCacheable, keptBodyOf } from ${JSON.stringify(join(packageDir, 'pageCache'))}
import { inlineHashes, newNonce, policyHeaderName, policyValue } from ${JSON.stringify(join(packageDir, 'csp'))}
import { createRscHandler, notFoundRouteOf, pageSaidNotFound, queryAndParams } from ${JSON.stringify(join(packageDir, 'host'))}
import { asksForHostCall, backendFromEnv, backendHeaders, backendTarget, hostCallPath, httpHostCalls, withoutProtocolHeaders } from ${JSON.stringify(join(packageDir, 'hostCalls'))}
import { answerAtBuild, awaitingBuildAnswer, buildAnswerer, buildBudget, onBuildAnswer } from ${JSON.stringify(join(packageDir, 'buildScope'))}
import { backendVersions, installBackendVersionSource } from ${JSON.stringify(join(packageDir, 'changed'))}
import { RefreshOn, watchRender } from ${JSON.stringify(join(packageDir, 'js/refreshOn'))}
import { prerenderedBeside } from ${JSON.stringify(join(packageDir, 'files'))}
import { observeServed, quietAllowed } from ${JSON.stringify(join(packageDir, 'served'))}
import { inRequestSpan } from ${JSON.stringify(join(packageDir, 'tracing'))}
import { inlineFlight, inlineFlightStart } from ${JSON.stringify(join(packageDir, 'inlineFlight'))}
import { renderToReadableStream, decodeReply, decodeAction, decodeFormState, loadServerAction } from '@vitejs/plugin-rsc/rsc'
import { isQuery, queryCacheControl, isQueryValidationError, queryRefusal } from ${JSON.stringify(join(packageDir, 'query'))}
import { isClientBuilt, actionStanding, takesArgs, hostTarget, probeAction, declaresInput, limitOf } from ${JSON.stringify(join(packageDir, 'action'))}
import { checkOf, checkOnly } from ${JSON.stringify(join(packageDir, 'precognition'))}
import { actionAllowedOn } from ${JSON.stringify(join(packageDir, 'actionRoutes'))}
import __actionRoutes from 'virtual:rsc-kit/action-routes'
import { sprung, sprungForm } from ${JSON.stringify(join(packageDir, 'honeypot'))}
import { forgetCached } from ${JSON.stringify(join(packageDir, 'cache'))}
import { noteFallback as noteCaughtRead } from ${JSON.stringify(join(packageDir, 'request'))}
import { isOutdatedOptimizedDep, outdatedDepResponse } from ${JSON.stringify(join(packageDir, 'devReload'))}
import { devActionErrorResponse, isActionCall } from ${JSON.stringify(join(packageDir, 'devActionError'))}
import { sayUnroutedHost } from ${JSON.stringify(join(packageDir, 'hostRouting'))}
import { paramsFor, segmentNames, sharedDepth } from ${JSON.stringify(join(packageDir, 'routing'))}
import { Suspense, createElement, Fragment } from 'react'
import { AsyncLocalStorage } from 'node:async_hooks'
${imports.join('\n')}

type HostFn = (name: string, ...args: unknown[]) => Promise<unknown>
type LayoutEntry = { component: string; props?: Record<string, unknown> }
type SlotOverride = { component: string; props?: Record<string, unknown> }

const components: Record<string, any> = {
${mapEntries.join('\n')}
}

/**
 * The url schemas a page exported, by component name.
 *
 * Empty for a page that exported none, which is the common case — the lookup
 * below then hands the url through untouched and costs a property read.
 */
/**
 * The manifest to link from every page, or null when the app declared none.
 *
 * A literal rather than a define: defines are configured per environment and
 * this is read while rendering, in the rsc one. Generated in, so an app with
 * no manifest carries the word null and no branch worth taking.
 */
/** Head tags for the icons and share images found in app/. */
const APP_HEAD: { tag: any; props: Record<string, string> }[] = ${JSON.stringify(headTags(foundAssets))}

/** The share images found under app/, by the folder each is in - see shareImages.ts. */
const SHARE_IMAGES: Record<string, { openGraph?: string; twitter?: string }> = ${JSON.stringify(
    shareImageUrls(foundAssets),
  )}

const WEB_MANIFEST: { href: string; themeColor?: string } | null = ${JSON.stringify(
    webManifestOptions
      ? {
          href: MANIFEST_PATH,
          ...(webManifestOptions.themeColor ? { themeColor: webManifestOptions.themeColor } : {}),
        }
      : null,
  )}

const urlSchemas: Record<string, { params?: any; searchParams?: any; refreshOn?: any }> = {
${schemaEntries.join('\n')}
}

/** route.ts modules, by the name the manifest matched. */
const apiRoutes: Record<string, any> = {
${apiEntries.join('\n')}
}

/**
 * Answer an api route.
 *
 * The handler is handed an ordinary Request and the route params, and whatever
 * Response it returns is the answer. Nothing renders; there is no payload and
 * no client involved.
 *
 * HEAD falls back to GET, which is what the spec says it is — the same response
 * without a body. Answering 405 instead breaks link checkers and anything that
 * probes before it fetches.
 */
/**
 * A promise that does not start until something awaits it.
 *
 * A thenable rather than a promise for the reason pageSearchParams is one:
 * every handler is handed all three of these whether it reads them or not, and
 * a real promise would run the work - and record the read - for every route on
 * every request.
 */
function lazily<T>(start: () => Promise<T>): Promise<T> {
  let pending: Promise<T> | null = null

  const begin = (): Promise<T> => {
    if (!pending) {
      pending = start()
      pending.catch(() => {})
    }

    return pending
  }

  return {
    then: (ok, fail) => begin().then(ok, fail),
    catch: (fail) => begin().catch(fail),
    finally: (done) => begin().finally(done),
  } as Promise<T>
}

/** Whether a method may carry a body worth reading. */
function hasBody(method: string): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE'
}

/**
 * What an api route answers when its own schema refused the request.
 *
 * Three statuses, because the three failures are three different things and
 * collapsing them would leave a client unable to tell a url that names nothing
 * from one it addressed wrongly:
 *
 *   404  the params do not describe a resource - the url names nothing
 *   400  the query string is wrong - the resource exists, the request did not
 *   422  the body is wrong - the same status an action returns for the same
 *        failure, so a client has one shape to handle
 */
function refusedInput(error: unknown): Response {
  const json = (status: number, payload: unknown) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })

  if (isNotFoundSignal(error)) return json(404, { message: 'Not found' })

  if (isSearchParamsError(error)) {
    return json(400, { message: error.message, errors: error.errors })
  }

  if (isBodyError(error)) return json(422, { message: error.message, errors: error.errors })

  throw error
}

export async function handleApiRoute(
  name: string,
  request: Request,
  params: Record<string, string>,
  allow: string,
): Promise<Response> {
  await instrumented()
  applyHost()

  const mod = apiRoutes[name]
  const method = request.method
  const handler = mod?.[method] ?? (method === 'HEAD' ? mod?.GET : undefined)

  if (!handler) {
    // OPTIONS asks what the url answers, and the route's exports already say:
    // a route that did not write one is not refusing to be asked. One that
    // answers a cross-origin preflight exports its own, with its CORS headers.
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: allow } })

    // Allow is not optional on a 405: without it a client cannot tell which
    // methods would have worked, and neither can a person reading the logs.
    return new Response('Method not allowed', { status: 405, headers: { Allow: allow } })
  }

  if (hasBody(method)) refuseMalformedJson(request)

  // Awaited by the handler, not before it - the same shape a page's props have,
  // and for more than symmetry. A route that never awaits its query string
  // provably does not vary by it, so the build can store one answer and the
  // host can serve it for any query at all. Resolved eagerly here, that fact
  // is unknowable and every ?utm_source= misses the stored answer.
  //
  // Schemas stay optional per route and per kind. A route that exported none
  // gets the raw params, the URLSearchParams, and a body nobody has read.
  const input = {
    params: lazily(() => parseParams(mod.params, params)),
    searchParams: lazily(() => {
      // Declaring a schema is itself a statement that the query matters, so a
      // route with one is treated as varying by it whether or not the handler
      // reaches for the value.
      noteRequestRead('searchParams')

      // Through urlOf, so the build's probe books this read to searchParams
      // rather than to the url - a route reads request.url itself when it
      // wants the query the Next way, and that read is the one that matters.
      return parseSearchParams(mod.searchParams, new URL(urlOf(request)).searchParams)
    }),
    body: hasBody(method) ? lazily(() => parseBody(mod.body, request)) : undefined,
  }

  if (mod.searchParams) noteRequestRead('searchParams')

  let answer
  try {
    answer = await handler(request, input)
  } catch (error) {
    // A refusal raised by one of the thenables above surfaces here, because the
    // handler awaited it and did not catch it. Anything else is the route's own
    // failure and is left to the caller.
    return refusedInput(error)
  }

  // A HEAD answered by GET must not carry a body.
  if (method === 'HEAD' && answer instanceof Response) {
    return new Response(null, { status: answer.status, headers: answer.headers })
  }

  return answer
}

const metadataMap: Record<string, { static?: any; generate?: (p: any) => any; viewport?: any; writes?: { charset: boolean; viewport: boolean } }> = {
${metaEntries.join('\n')}
}

/**
 * The viewport, in Next's shape: export const viewport on a layout or page,
 * layouts outer to inner then the page, merged per key. What is not set is
 * Next's default - width=device-width, initial-scale=1 - because a layout
 * ported from Next never wrote the tag: Next put it there, and a page with
 * no viewport meta is the desktop layout on a phone, which is how a port
 * found out.
 */
function resolveViewport(component: string, layouts: LayoutEntry[]): Record<string, unknown> {
  const merged: Record<string, unknown> = { width: 'device-width', initialScale: 1 }

  for (const l of layouts) Object.assign(merged, metadataMap[l.component]?.viewport ?? {})
  Object.assign(merged, metadataMap[component]?.viewport ?? {})

  return merged
}

/** The content attribute for a viewport object, spelled the way browsers read it. */
function viewportContent(viewport: Record<string, unknown>): string {
  const names: Record<string, string> = {
    width: 'width',
    height: 'height',
    initialScale: 'initial-scale',
    minimumScale: 'minimum-scale',
    maximumScale: 'maximum-scale',
    userScalable: 'user-scalable',
    viewportFit: 'viewport-fit',
    interactiveWidget: 'interactive-widget',
  }
  const parts: string[] = []

  for (const [key, name] of Object.entries(names)) {
    const value = viewport[key]

    if (value === undefined || value === null) continue

    parts.push(name + '=' + (typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value)))
  }

  return parts.join(', ')
}

/** Whether any file on the route renders the tag itself. */
function routeWrites(component: string, layouts: LayoutEntry[], tag: 'charset' | 'viewport'): boolean {
  return [...layouts.map((l) => l.component), component].some((name) => metadataMap[name]?.writes?.[tag] === true)
}

const staticParamsMap: Record<string, (args: { params: Record<string, string> }) => any> = {
${paramEntries.join('\n')}
}

/**
 * The route table this bundle was built from.
 *
 * Embedded rather than read back from routes.json, so a host cannot pair a
 * fresh bundle with a stale manifest — the two came out of the same build and
 * now cannot be separated. The file is still written, because a host that
 * cannot import a JavaScript module has no other way to read it.
 */
export function manifest(): any {
  return ${JSON.stringify(routeManifest())}
}

/**
 * The stylesheet and the client entry every document of this build links,
 * from the build's own manifest, for the host's Link header - a CDN sends
 * it ahead as 103 Early Hints. The root layout's stylesheet is the one the
 * document carries; the entry's own is usually empty, and either way both
 * are named. See earlyHints.ts.
 */
export function criticalAssets(): { styles: string[]; modules: string[]; fonts: string[] } {
  // Nothing to send ahead in development: the entry is Vite's own url, and
  // there is no CDN in front to hint.
  if (import.meta.env.DEV) return { styles: [], modules: [], fonts: [] }

  const manifest = __rsc_assets as {
    clientEntryUrl?: string
    clientEntryDeps?: { css?: string[] }
    serverResources?: Record<string, { css?: string[] }>
  }
  const styles = new Set<string>(manifest.clientEntryDeps?.css ?? [])

  const rootLayouts = ['app/layout.tsx', 'app/layout.jsx', 'app/layout.ts', 'app/layout.js']

  for (const [file, resources] of Object.entries(manifest.serverResources ?? {})) {
    if (rootLayouts.some((name) => file === name || file.endsWith('/' + name))) {
      for (const href of resources.css ?? []) styles.add(href)
    }
  }

  return {
    styles: [...styles],
    modules: manifest.clientEntryUrl ? [manifest.clientEntryUrl] : [],
    fonts: [],
  }
}

let cachedBuildId: string | null = null

/**
 * What this build's client is, as a short id.
 *
 * Derived from the bootstrap script the document ships and the assets
 * manifest behind it - the entry, every client reference and the chunks
 * each loads - so two builds whose browsers would disagree never share one.
 * The host puts it on every answer and compares it against what a client
 * says it is running; a mismatch on a payload request is a 409, and the
 * client loads the document instead. Read once, on demand, because the
 * bootstrap content is a build product this bundle only reaches at runtime.
 */
export async function buildId(): Promise<string> {
  if (cachedBuildId !== null) return cachedBuildId

  // The bootstrap script names the entry; the assets manifest names every
  // client reference and the chunks each loads. A client component added
  // to a layout changes the manifest and not always the entry - the
  // reference map is its own chunk - and that is exactly the change an old
  // client cannot survive, so the id covers both.
  const content: string =
    (await (import.meta as any).viteRsc.loadBootstrapScriptContent('index')) + JSON.stringify(__rsc_assets)
  let hash = 2166136261

  for (let i = 0; i < content.length; i++) {
    hash ^= content.charCodeAt(i)
    hash = Math.imul(hash, 16777619) >>> 0
  }

  cachedBuildId = hash.toString(16).padStart(8, '0')

  return cachedBuildId
}

/**
 * For each server action id, who may call it (action.ts, ActionStanding) and
 * what it takes. The build asks after the bundle exists, because the answer
 * is a mark on the loaded function and nothing static could tell a wrapped
 * export from a bare one.
 */
export async function probeActions(ids: string[]): Promise<Record<string, 'passed' | 'refused' | 'errored'>> {
  // createTestApp().anonymous(): each action's checks, run as a caller with
  // no cookie and no Authorization header, the body never reached. An action
  // with no checks of its own to run (a backend's, the engine's) is not here.
  const out: Record<string, 'passed' | 'refused' | 'errored'> = {}

  for (const id of ids) {
    let fn: unknown = null

    try {
      fn = await loadServerAction(id)
    } catch {
      continue
    }

    const probed = await withRequest({ url: 'http://anonymous.test/', headers: {} }, async () => probeAction(fn))

    if (probed !== null) out[id] = probed
  }

  return out
}

export async function auditActions(ids: string[]): Promise<{ id: string; client: boolean; query: boolean; standing: string; input: boolean; args: boolean; target: string | null }[]> {
  const out: { id: string; client: boolean; query: boolean; standing: string; input: boolean; args: boolean; target: string | null }[] = []

  for (const id of ids) {
    let fn: unknown = null

    try {
      fn = await loadServerAction(id)
    } catch {
      continue
    }

    if (typeof fn !== 'function') continue

    out.push({
      id,
      client: isClientBuilt(fn),
      query: isQuery(fn),
      standing: actionStanding(fn),
      input: declaresInput(fn),
      args: takesArgs(fn),
      target: hostTarget(fn),
    })
  }

  return out
}

/**
 * The param sets a route declares, or null when it declares none.
 *
 * Null and [] are different answers: no generateStaticParams means the route
 * is rendered on demand, an empty array means the app looked and there is
 * nothing to build. Collapsing them silently prerenders nothing for a route
 * that asked for everything, or the reverse.
 */
export async function getStaticParams(component: string, params: Record<string, string> = {}): Promise<Record<string, string>[] | null> {
  await instrumented()

  const generate = staticParamsMap[component]

  if (!generate) return null

  // The values the layouts above already chose, as Next passes them: a page
  // under [locale] can list the slugs of that locale.
  return (await generate({ params })) as Record<string, string>[]
}

// The host installs its callable via installHostFn. The global must be set
// synchronously INSIDE each render fn (applyHost) right before
// renderToReadableStream — setting it once ahead of a separate render call does
// not reach the Flight render.
const HOST_GLOBAL = ${JSON.stringify(hostGlobal)}

// For defineBlueprint({ actions: { create: contactSend } }): which backend function each
// generated action calls, and what each function takes. On the global because
// a form is defined as its module loads, and read when it first renders, by
// which time this entry has run.
;(globalThis as Record<symbol, unknown>)[Symbol.for('rsc-kit.host-forms')] = {
  actions: new Map<unknown, string>(${
    Object.keys(hostActions).length > 0
      ? '[' +
        Object.entries(hostActions)
          .flatMap(([, exports], i) =>
            Object.entries(exports).map(
              ([name, target]) => `[__rsc_host_actions_${i}[${JSON.stringify(name)}], ${JSON.stringify(target)}]`,
            ),
          )
          .join(', ') +
        ']'
      : ''
  }),
  inputs: ${JSON.stringify(formInputs(hostTypes, hostDefs))},
  // Which of them the backend can check without running - see checkOnly().
  validates: new Set<string>(${JSON.stringify(hostValidates)}),
}

/**
 * The reserved name a host answers route middleware on.
 *
 * Prefixed so it cannot collide with a function an application registered.
 * A host that has never heard of it answers "no such function", which
 * throws — the correct answer for a guarded route on a host that cannot
 * check the guard.
 */
const HOST_MIDDLEWARE_FN = '__rsc.middleware'

/**
 * instrumentation.ts's register(), once.
 *
 * On a long-lived server it runs at startup: the entry is evaluated when the
 * process starts, and this begins then, so env that fails validation fails
 * the boot rather than the first visitor, and the first request does not
 * pay for it. On a Worker there is no startup — an isolate is created for a
 * request, and a binding is only readable once one has arrived — so it runs
 * at the first request of each isolate instead. Every entry point awaits it
 * either way, which is what makes "before the first render" hold whether the
 * caller is the built server, the dev server or the prerender.
 *
 * A rejection is not memoised. Env that fails validation fails the same way
 * on every request, which is right; a database that was not up yet gets
 * asked again rather than leaving the process permanently refusing. In
 * production a startup failure is reported and the process exits, because a
 * server that could not bootstrap has nothing correct to serve; the dev
 * server stays up and reports it on the page instead.
 */
let __instrumented: Promise<void> | null = null

function instrumented(): Promise<void> {
  if (!__instrumented) {
    __instrumented = Promise.resolve()
      .then(() => __instrumentation.register?.())
      .then(
        () => undefined,
        (error) => {
          __instrumented = null
          throw error
        },
      )
  }

  return __instrumented
}

// Workers name themselves; nothing else does. Where there is a process to
// start, start now.
const isolateRuntime = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers'

// instrumentation.ts's shutdown(), for the server's shutdown plugin
// (SHUTDOWN_PLUGIN in vite.ts), which calls it once in-flight requests have
// drained and then exits. Handed over on globalThis rather than through a
// request: every request reaches this module, and one carrying a header must
// not be able to close the app's database pool.
if (!isolateRuntime) {
  ;(globalThis as { __rscKitShutdown?: () => unknown }).__rscKitShutdown = () => __instrumentation.shutdown?.()
}

// Started to run a command (src/commands), not to serve: register() waits for
// the command that asks for it, rather than running at import.
if (__instrumentation.register && !isolateRuntime && !(globalThis as Record<symbol, unknown>)[Symbol.for('rsc-kit.command')]) {
  instrumented().catch((error) => {
    console.error('[rsc-kit] instrumentation.ts register() failed:', error)

    if (!import.meta.env.DEV && typeof process !== 'undefined' && typeof process.exit === 'function') {
      process.exit(1)
    }
  })
}

let currentHost: HostFn | null = null

/**
 * What answers a url this app does not own, in place of the backend.
 *
 * For createTestApp({ backend }): a url the app forwards to its backend
 * reaches the test instead of a server that is not running, which answered
 * every one with a 502.
 */
let backendForward: ((request: Request) => Response | Promise<Response>) | null = null

export function installBackendForward(fn: ((request: Request) => Response | Promise<Response>) | null) {
  backendForward = fn
}

/**
 * Whether the backend answers, for /_rsc/health: null when there is no
 * backend to ask, "ok" when it answered, and otherwise why not.
 *
 * Asks the route guards with none to run - every adapter passes an empty
 * list, so the call runs no app code and touches no data, yet it goes all
 * the way: the address, the network, the secret, the adapter. A port that is
 * open but answering with the wrong secret is not ready, and this says so.
 */
export async function checkBackend(timeoutMs = 2000): Promise<string | null> {
  if (typeof installHostCallsOnce === 'function') installHostCallsOnce()

  const host = currentHost

  if (!host) return null

  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    const answer = await Promise.race([
      host('__rsc.middleware', []),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('no answer within ' + timeoutMs + 'ms')), timeoutMs)
      }),
    ])

    return answer === true ? 'ok' : 'answered ' + JSON.stringify(answer) + ' to an empty guard check'
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  } finally {
    clearTimeout(timer)
  }
}

export function installHostFn(fn: HostFn) {
  currentHost = fn
  // The host keeps the versions a page refreshes on, read through it.
  // Uninstalled, they are this process's own again.
  installBackendVersionSource(backendVersions(fn))
  return () => {
    if (currentHost === fn) {
      currentHost = null
      installBackendVersionSource(null)
    }
  }
}

/**
 * The probe's stand-in host, for whichever render is asking.
 *
 * Held in async context rather than on the global, because two prerenders
 * running at once each need their own. The previous shape saved the real host,
 * overwrote the global and restored it afterwards — correct for one render at
 * a time and silently wrong for two: the second overwrites the first's saved
 * value, and both pages then call whichever closure assigned last, so
 * usedDynamicApis is recorded against the wrong page and routes are
 * misclassified. Benign for a host that installs none; wrong for any host
 * that does.
 */
const probeHost = new AsyncLocalStorage<(...args: unknown[]) => Promise<unknown>>()

function applyHost() {
  // A dispatcher, installed once. App code calls a global; which implementation
  // that reaches is a question about the render it is inside.
  //
  ;(globalThis as Record<string, unknown>)[HOST_GLOBAL] = (...args: unknown[]) => {
    // A build's answers before the installed host: nothing in a build is for
    // anyone, and a host installed there would answer as though it were.
    const fn = probeHost.getStore() ?? (buildAnswerer() ? (...a: unknown[]) => answerAtBuild(a) : currentHost)

    // An optional call was here, and it answered every rpc() with undefined
    // when no host was installed. undefined is a value: the component renders
    // with it, the render succeeds, and a prerender freezes the result. The
    // page then hydrates against an undefined prop, the client component reads
    // a property of it, React unmounts the document, and the browser shows a
    // blank page with nothing in the console.
    //
    // No backticks in this region — everything from the generated entry
    // onward is a template literal, and one ends it here.
    // Rejected rather than thrown: rpc() is documented to return a promise, so
    // a caller that stores it before awaiting must get a rejection, not an
    // exception from the call itself.
    if (!fn) {
      return Promise.reject(
        new Error(
          'No host callable is installed, so ' + String(args[0]) + ' cannot be answered. ' +
            'A render that needs the host must either run with one installed or be probed.',
        ),
      )
    }

${devOverlayCall()}    return fn(...args)
  }
}

/**
 * Which layout renders a given slot.
 *
 * The slot component's own path names the directory that declares it:
 * app/docs/@modal/default is declared in app/docs, and the layout there is the
 * one whose props it belongs in. Falls back to the innermost layout when
 * nothing matches, which is the shape a single-layout app has anyway.
 */
function ownerLayoutIndex(slotComponent: string, layouts: LayoutEntry[]): number {
  const at = slotComponent.indexOf('/@')
  if (at === -1) return layouts.length - 1

  const ownerDir = slotComponent.slice(0, at)
  const suffix = '/layout'
  const found = layouts.findIndex(
    (l) => (l.component.endsWith(suffix) ? l.component.slice(0, -suffix.length) : l.component) === ownerDir,
  )

  return found === -1 ? layouts.length - 1 : found
}

/**
 * The query string, prepared for a page that may never ask for it.
 *
 * Created for every render but awaited by almost none, so its rejection has to
 * be claimed here: an unhandled one fails the render of a page that did
 * nothing wrong. Awaiting it still surfaces the real error.
 */
function pageSearchParams(): Promise<URLSearchParams> {
  // Lazy. Every page is handed this whether it reads it or not, and reading the
  // request is what marks a page as needing one — so starting it eagerly told
  // the build that every page was dynamic, and put url() beside every route in
  // the output as though someone had written it.
  //
  // A thenable rather than a promise, so nothing happens until a page awaits.
  let pending: Promise<URLSearchParams> | null = null

  const start = (): Promise<URLSearchParams> => {
    if (!pending) {
      pending = requestSearchParams()

      // Attached here for the same reason it always was: during a prerender
      // this never settles, and an unobserved rejection ends the process.
      pending.catch(() => {})
    }

    return pending
  }

  return {
    then: (ok, fail) => start().then(ok, fail),
    catch: (fail) => start().catch(fail),
    finally: (done) => start().finally(done),
  } as Promise<URLSearchParams>
}

/**
 * A page's params, through its own schema if it exported one.
 *
 * Laziness is preserved on purpose. The params promise may be one that never
 * settles - that is how the prerender probe says "not for any particular url"
 * - so this must not await eagerly. Chaining keeps a never-settling promise
 * never-settling, and the schema runs only if the page reads it.
 */
function checkedParams(
  schemas: { params?: any } | undefined,
  params: Promise<Record<string, unknown>>,
): Promise<unknown> {
  if (!schemas || !schemas.params) return params

  return params.then((value) => parseParams(schemas.params, value))
}

/**
 * A page's query string, through its own schema if it exported one.
 *
 * Wrapped as a thenable rather than chained, so a page that never reads the
 * query still never starts the read - the whole thing pageSearchParams exists
 * to guarantee. Calling .then on it here would start it for every page, and
 * every page would be reported as reading the request.
 */
function checkedSearchParams(
  schemas: { searchParams?: any } | undefined,
  search: Promise<URLSearchParams>,
): Promise<unknown> {
  if (!schemas || !schemas.searchParams) return search

  let pending: Promise<unknown> | null = null

  const start = (): Promise<unknown> => {
    if (!pending) {
      pending = search.then((value) => parseSearchParams(schemas.searchParams, value))
      pending.catch(() => {})
    }

    return pending
  }

  return {
    then: (ok, fail) => start().then(ok, fail),
    catch: (fail) => start().catch(fail),
    finally: (done) => start().finally(done),
  } as Promise<unknown>
}

let errorChains: Record<string, string[]> | null = null

let notFoundChains: Record<string, string[]> | null = null

/** The not-found.tsx files above a component, outermost first. */
function notFoundChain(component: string): string[] {
  if (!notFoundChains) {
    notFoundChains = {}

    for (const route of manifest().routes as { component: string; notFounds?: string[] }[]) {
      if (route.notFounds?.length) notFoundChains[route.component] = route.notFounds
    }
  }

  return notFoundChains[component] ?? []
}

/** The error.tsx files above a component, outermost first. */
function errorChain(component: string): string[] {
  if (!errorChains) {
    errorChains = {}

    for (const route of manifest().routes as { component: string; errors?: string[] }[]) {
      if (route.errors?.length) errorChains[route.component] = route.errors
    }
  }

  return errorChains[component] ?? []
}

/**
 * The params of a render for a route's pattern rather than one url: they
 * never settle, so whatever awaits them suspends and the rest is the shell.
 * Marked, so a layout awaiting them can be named in the build's refusal.
 */
const unknownParams = new WeakSet<Promise<unknown>>()

function patternParams(): Promise<Record<string, unknown>> {
  const never = new Promise<Record<string, unknown>>(() => {})

  unknownParams.add(never)

  return never
}

/**
 * What a layout is handed as params: its own segments' and those above it.
 *
 * During the pattern render, a layout with no dynamic segment of its own has
 * nothing to wait for and gets its empty params at once. One with a segment
 * waits forever, and says so - "params in app/[team]/layout" - so the build
 * names the layout rather than whichever read happened to be last.
 */
function layoutParams(component: string, params: Promise<Record<string, unknown>>): Promise<Record<string, unknown>> {
  if (!unknownParams.has(params)) return params.then((all) => paramsFor(component, all))

  if (segmentNames(component).length === 0) return Promise.resolve({})

  const by = 'params in ' + (component.startsWith('app/') ? component.slice(4) : component)

  return {
    then(resolve, reject) {
      noteRequestRead(by)

      return params.then(resolve, reject)
    },
    catch: (reject) => params.catch(reject),
    finally: (done) => params.finally(done),
    [Symbol.toStringTag]: 'Promise',
  } as Promise<Record<string, unknown>>
}

// Composition: layout(outer..inner) > Suspense(loading, innermost-first) > page.
function buildElement(
  component: string,
  props: Record<string, unknown>,
  layouts: LayoutEntry[],
  loadings: string[],
  parallelSlots: Record<string, string>,
  slotOverrides: Record<string, SlotOverride>,
  head: unknown[] = [],
  from = 0,
  pageKey = '',
  bootstrap = true,
  // What await params gives the page. A never-settling one is how the
  // prerender probe says "not for any particular url": the page suspends where
  // it reads, everything above it still paints, and that is a shell one file
  // can serve for every url the route matches.
  params: Promise<Record<string, unknown>> = Promise.resolve(props),
  // The url the client hooks answer with during a server render, when it is
  // not the page key. Undefined: the page key, or unknown when that is
  // empty. Null: unknown, whatever the key - the payload a pattern shell's
  // document boots from is keyed by its url and still must not know it.
  pathname: string | null | undefined = undefined,
) {
  const Component = components[component]
  if (!Component) throw new Error('The route table names ' + component + ', which this build does not have. Rebuild, and restart the renderer.')

  // Rendered at the top and again inside every boundary, and always with
  // the runtime - so a segment has the same shape whichever way it arrived.
  // A page reached by a partial navigation had the provider at the root of
  // its segment, a page reached by a document load had it outside every
  // boundary, and a revalidation rendered with no page key had none: React
  // saw a different component at the root of the segment and remounted
  // everything under it. A port lost the one-time secret in a modal that
  // way. With the provider at every level the three trees agree.
  const rendered = pathname === undefined ? pageKey || null : pathname
  const withPathname = (node: unknown): unknown =>
    bootstrap ? createElement(PathnameProvider, { value: rendered }, node) : node

  // Awaitable rather than spread. Spread, a page reads its slug synchronously
  // and renders to completion during the probe — producing a page about an
  // invented value, right for nothing — which is why such a route could only
  // ever be rendered per request.
  const schemas = urlSchemas[component]
  const pageProps = {
    params: checkedParams(schemas, params),
    searchParams: checkedSearchParams(schemas, pageSearchParams()),
  }

  // For what a section refreshes on, which is a function of the page's
  // params whether the section is rendered by the page or alone.
  notePageProps(pageProps)

  let element = createElement(Component, pageProps)

  // What the page itself refreshes on, rendered beside it: when one of its
  // names is said to have changed, the tab asks for the page again. Not for a
  // page that ends in notFound() - see watchRender.
  if (schemas?.refreshOn) {
    const { Region, rendered } = watchRender(Component)

    element = createElement(
      Fragment,
      null,
      createElement(RefreshOn, { key: 'refreshOn', target: 'page', refreshOn: schemas.refreshOn, props: pageProps, rendered }),
      createElement(Fragment, { key: 'page' }, createElement(Region, pageProps)),
    )
  }

  // Through LoadingBoundary when the runtime is shipped, so a server render
  // can tell the engine's boundary from one the developer wrote by name -
  // see that file. A page shipping no runtime gets a plain Suspense: a
  // client component would drag React in for a wrapper nothing can use.
  for (let i = loadings.length - 1; i >= 0; i--) {
    const Loading = components[loadings[i]]
    const fallback = Loading ? createElement(Loading) : null

    element = bootstrap
      ? createElement(LoadingBoundary, { fallback }, element)
      : createElement(Suspense, { fallback }, element)
  }

  // Outside the Suspense boundary, innermost first — the nearest error.tsx to
  // the failure answers, the same rule loading.tsx follows. Outside, so a
  // component that throws while its fallback is showing is still caught.
  //
  // Read from the route table rather than passed in, for the same reason the
  // middleware chain is: every render path is covered by construction, and no
  // caller has to remember to forward them.
  const errors = errorChain(component)

  for (let i = errors.length - 1; i >= 0; i--) {
    const Fallback = components[errors[i]]

    if (!Fallback) continue

    element = createElement(
      RouteErrorBoundary,
      { fallback: Fallback as never, resetKey: pageKey || component },
      element,
    )
  }

  // Outermost, for a throw no error.tsx covers - including one in a layout,
  // which the boundary inside that layout cannot see. Without it React
  // unmounted the document on hydration: a black page with the cause nowhere
  // near it. Only with the runtime: it is a client component, and a route
  // shipping none has nothing to catch with.
  if (bootstrap) {
    element = createElement(
      RouteErrorBoundary,
      { fallback: DefaultRouteError as never, resetKey: pageKey || component },
      element,
    )
  }

  // <title>/<meta> go OUTSIDE the Suspense boundaries so they reach the shell
  // immediately — inside, they would be withheld until the page's data
  // resolves, delaying the whole document on a slow page.
  if (head.length) element = createElement(Fragment, null, ...head, element)

  // A slot belongs to the layout in the directory that declares it, which is
  // not necessarily the innermost one: slots are collected by walking up from
  // the page to the app root. Handing every slot to the innermost layout drops
  // any the innermost does not declare, silently — the page renders, the modal
  // just never appears.
  const slotsByLayout = new Map<number, Record<string, unknown>>()

  for (const [slot, value] of Object.entries(parallelSlots)) {
    const override = slotOverrides[slot]
    let rendered: unknown = null

    // Slot components are pages too — an interceptor is a page in a slot — so
    // they get the same awaitables the page does rather than spread values.
    if (override) {
      const OverrideComp = components[override.component]
      rendered = OverrideComp
        ? createElement(OverrideComp, {
            params: Promise.resolve(override.props ?? {}),
            searchParams: pageSearchParams(),
          })
        : null
    } else {
      const SlotComp = components[value]
      rendered = SlotComp
        ? createElement(SlotComp, { params, searchParams: pageSearchParams() })
        : null
    }

    const owner = ownerLayoutIndex(value, layouts)
    if (owner < from) continue

    const bucket = slotsByLayout.get(owner) ?? {}
    // Wrapped so an action can put a re-rendered slot here without the page
    // around it being asked for again. With nothing stored the boundary
    // renders exactly what is passed, so this changes nothing on its own.
    bucket[slot] = bootstrap ? createElement(SlotBoundary, { name: slot }, rendered) : rendered
    slotsByLayout.set(owner, bucket)
  }

  // Indices stay absolute: from skips the layouts the client already has
  // mounted, so slot ownership and boundary depth mean the same thing whether
  // this is a whole document or one segment of it.
  for (let i = layouts.length - 1; i >= from; i--) {
    const Layout = components[layouts[i].component]
    if (!Layout) continue

    // The seam a navigation can replace on its own. Depth counts from the
    // outermost layout, so depth 1 is everything below the root layout and the
    // deepest boundary wraps the page alone. With nothing in the client store
    // these render their children unchanged.
    //
    // It is a client component, so a route shipping no runtime must not get
    // one — otherwise every page would drag React in for a seam nothing can
    // use, and no page could ever be JS-free.
    if (bootstrap) {
      element = createElement(SegmentBoundary, { depth: i + 1, pageKey }, withPathname(element))
    }

    // Its own segments' params and those above it, awaitable as a page's
    // are: a layout above [team] is kept mounted across teams, so a deeper
    // value handed to it would go stale. See paramsFor.
    const own = layouts[i].component
    element = createElement(Layout, {
      ...(layouts[i].props ?? {}),
      params: layoutParams(own, params),
      ...(slotsByLayout.get(i) ?? {}),
      children: element,
    })
  }

  // And outside the boundaries, for the root layout, which is above them all.
  return withPathname(element)
}

// Resolve route metadata into React elements. React 19 hoists <title>/<meta>
// rendered anywhere in the tree into <head> — so the "vite way" for metadata is
// to render it as elements, rather than a backend injecting a <head> string.
/** Whether any file of this route generates its metadata - then it streams. */
function metadataStreams(component: string, layouts: LayoutEntry[]): boolean {
  return [component, ...layouts.map((l) => l.component)].some((c) => Boolean(metadataMap[c]?.generate))
}

/** The page's generated metadata, rendered when it resolves: its own boundary, so nothing waits for it. */
async function StreamedMetadata({
  load,
  render,
}: {
  load: () => Promise<Record<string, unknown> | null>
  render: (md: Record<string, unknown> | null) => unknown[]
}) {
  return render(await load()) as never
}

async function renderTree(
  component: string,
  props: Record<string, unknown>,
  layouts: LayoutEntry[],
  loadings: string[],
  parallelSlots: Record<string, string>,
  slotOverrides: Record<string, SlotOverride>,
  from = 0,
  pageKey = '',
  bootstrap = true,
  params?: Promise<Record<string, unknown>>,
  pathname: string | null | undefined = undefined,
  // What generateMetadata is given, when it is not what the page is given.
  // A resume of a pattern shell renders the page for its real params and
  // the metadata as the shell did - left out where it read them - because
  // a tree with a <title> the shell had not got is a tree that does not
  // match, and React then fills nothing.
  metadataParams: Promise<Record<string, unknown>> | undefined = params,
) {
  // The FULL chain, always: a title template lives on an outer layout, and a
  // partial render still has to produce the same <title> the whole document
  // would have.
  // The params promise travels too: during the pattern probe it never
  // settles, and a generateMetadata that reads it is then left out of the
  // shell rather than run against the placeholder - see resolveMetadata.
  const head: unknown[] = []

  // Rendered into the tree rather than written into the app's layout: React
  // hoists a link and a meta into <head> from anywhere, so this works for an
  // app that already has a layout and never asks anyone to edit one. The
  // engine knows the manifest exists; the app should not have to.
  // Icons and share images the build found in app/. Rendered here so React
  // hoists them into <head>, the same way the manifest link is — an app never
  // edits its layout to get a favicon.
  // Where the site lives, for making a relative image or url absolute. Read
  // here, above the found images, because those are the ones most likely to
  // be relative: an opengraph-image.png in app/ is emitted as /_app/..., and a
  // share-card scraper needs the origin in front of it.
  // What Next wrote into every document without being asked, and a layout
  // copied from a Next app therefore never writes: the charset, and the
  // viewport - without which a phone lays the page out at desktop width.
  // Rendered unless a file on the route renders the tag itself.
  if (!routeWrites(component, layouts, 'charset')) head.push(createElement('meta', { key: '__cs', charSet: 'utf-8' }))

  const viewport = resolveViewport(component, layouts)

  if (!routeWrites(component, layouts, 'viewport')) {
    head.push(createElement('meta', { key: '__vp', name: 'viewport', content: viewportContent(viewport) }))
  }

  // themeColor and colorScheme live on the viewport export in Next, and one
  // set there wins over the web manifest's colour below.
  const themeColors = viewport.themeColor as string | { media?: string; color: string }[] | undefined

  if (typeof themeColors === 'string') {
    head.push(createElement('meta', { key: '__vtc', name: 'theme-color', content: themeColors }))
  } else if (Array.isArray(themeColors)) {
    for (const [i, entry] of themeColors.entries()) {
      head.push(createElement('meta', { key: '__vtc' + i, name: 'theme-color', content: entry.color, ...(entry.media ? { media: entry.media } : {}) }))
    }
  }
  if (typeof viewport.colorScheme === 'string') {
    head.push(createElement('meta', { key: '__vcs', name: 'color-scheme', content: viewport.colorScheme }))
  }

  if (WEB_MANIFEST) {
    head.push(createElement('link', { key: '__mf', rel: 'manifest', href: WEB_MANIFEST.href }))

    if (WEB_MANIFEST.themeColor && themeColors === undefined) {
      head.push(
        createElement('meta', { key: '__tc', name: 'theme-color', content: WEB_MANIFEST.themeColor }),
      )
    }
  }

  // Which build this document is, for the client to say on every navigation
  // - read from the document rather than learned from the first answer,
  // because a document a service worker served from its cache is the last
  // build's while the answers are this one's. An id, not a version number.
  if (bootstrap) head.push(createElement('meta', { key: '__v', name: 'rsc-kit:build', content: await buildId() }))

  // What the page's metadata adds - its title, description, share tags,
  // robots, icons - and the found icons and share images, made absolute
  // against its metadataBase.
  const metadataHead = (md: Record<string, unknown> | null): unknown[] => {
    const head: unknown[] = []
    const base = metadataBaseOf(md?.metadataBase)
    const absolute = (value: unknown, share = false): string => againstBase(value, base, share)

    for (const [i, found] of APP_HEAD.entries()) {
      head.push(createElement(found.tag, { key: '__a' + i, ...found.props }))
    }

    // The share image files found in app/. The nearest to this page is its
    // card - unless its metadata exports images from a segment nearer still,
    // in which case the file is left out and the exported ones render, so a
    // page that names its own image replaces the site's instead of following
    // it. Scrapers read the first og:image they meet; a second after the
    // site's would be a card that never changes.
    const folder = folderOf(component)
    const sources = md ? imageSources.get(md) : undefined
    const shared = (kind: 'openGraph' | 'twitter') => {
      const file = nearestShareImage(SHARE_IMAGES, folder, kind)
      const source = sources?.[kind]

      return fileWins(file, source?.exports ? source : null) ? file : null
    }
    const ogFile = shared('openGraph')
    const twitterFile = shared('twitter')

    if (ogFile) head.push(createElement('meta', { key: '__og', property: 'og:image', content: absolute(ogFile.href, true) }))

    if (twitterFile) {
      head.push(createElement('meta', { key: '__tw', name: 'twitter:image', content: absolute(twitterFile.href, true) }))

      // The card a twitter image implies, unless the page named its own.
      if ((md?.twitter as { card?: unknown } | undefined)?.card == null) {
        head.push(createElement('meta', { key: '__twc', name: 'twitter:card', content: 'summary_large_image' }))
      }
    }

    if (md) {
      if (md.title != null) {
        // The element is what a server render puts in <head>, and what a route
        // with no runtime relies on entirely.
        head.push(createElement('title', { key: '__t' }, String(md.title)))

        // And the effect is what keeps it right once pages are retained — see
        // DocumentTitle. Only where there is a runtime to run it: a client
        // component on a route that ships none is refused by the build.
        if (bootstrap) head.push(createElement(DocumentTitle, { key: '__ts', title: String(md.title) }))
      }
      if (md.description != null) head.push(createElement('meta', { key: '__d', name: 'description', content: String(md.description) }))
      // The name only, never the version - see the identify option.
      if (manifest().build?.identify) head.push(createElement('meta', { key: '__g', name: 'generator', content: 'rsc-kit' }))
    }

    if (md) {

      // robots is a string, or the object Next takes: index and follow as
      // their no- forms, the flags by name, the limits as name:value. googleBot
      // is the same shape for the googlebot tag. The object used to fall
      // through to the catch-all below as "[object Object]" - which no crawler
      // reads, on the one page that asked not to be indexed.
      const robotsContent = (value: unknown): string => {
        if (typeof value !== 'object' || value === null) return String(value)

        const r = value as Record<string, unknown>
        const parts: string[] = []

        if (r.index != null) parts.push(r.index ? 'index' : 'noindex')
        if (r.follow != null) parts.push(r.follow ? 'follow' : 'nofollow')
        for (const flag of ['noarchive', 'nosnippet', 'noimageindex', 'nocache', 'notranslate', 'indexifembedded', 'nositelinkssearchbox']) {
          if (r[flag]) parts.push(flag)
        }
        if (r.unavailable_after != null) parts.push('unavailable_after: ' + String(r.unavailable_after))
        for (const limit of ['max-video-preview', 'max-image-preview', 'max-snippet']) {
          if (r[limit] != null) parts.push(limit + ':' + String(r[limit]))
        }

        return parts.join(', ')
      }

      if (md.robots != null) {
        head.push(createElement('meta', { key: '__r', name: 'robots', content: robotsContent(md.robots) }))

        const bot = typeof md.robots === 'object' ? (md.robots as { googleBot?: unknown }).googleBot : null

        if (bot != null) head.push(createElement('meta', { key: '__rg', name: 'googlebot', content: robotsContent(bot) }))
      }

      // og: and its relatives are PROPERTY, not name. Facebook's scraper - and
      // Slack's, and LinkedIn's - reads only property=, so every og tag this
      // used to emit with name= was invisible to the thing it existed for.
      // Twitter reads name=, which is why the two are not one rule.
      const isProperty = (k: string) => /^(og|article|profile|book|music|video|fb):/.test(k)
      // The keys whose CONTENT is a url. Exact, plus the :url and :secure_url
      // spellings - not og:image:width, which a looser match turned into
      // https://site/1200 and no scraper would ever read.
      const isUrlKey = (k: string) => /^(og:image|og:url|twitter:image)(:(secure_)?url)?$/.test(k)
      const tag = (k: string, v: unknown) =>
        createElement('meta', {
          key: '__m_' + k + '_' + String(v).slice(0, 40),
          [isProperty(k) ? 'property' : 'name']: k,
          content: isUrlKey(k) ? absolute(v, true) : String(v),
        })

      // One image, or several. Each becomes its own og:image plus the size and
      // alt tags beside it, which is how a scraper is told which is which.
      const images = (prefix: string, value: unknown): void => {
        const list = Array.isArray(value) ? value : [value]

        for (const item of list) {
          if (item == null) continue

          if (typeof item === 'object' && !(item instanceof URL)) {
            const image = item as { url: unknown; width?: number; height?: number; alt?: string; type?: string }

            head.push(tag(prefix, image.url))
            if (image.width) head.push(tag(prefix + ':width', image.width))
            if (image.height) head.push(tag(prefix + ':height', image.height))
            if (image.alt) head.push(tag(prefix + ':alt', image.alt))
            if (image.type) head.push(tag(prefix + ':type', image.type))
          } else {
            head.push(tag(prefix, item))
          }
        }
      }

      if (md.openGraph) {
        const og = md.openGraph as Record<string, unknown>

        if (og.title != null) head.push(tag('og:title', og.title))
        if (og.description != null) head.push(tag('og:description', og.description))
        if (og.url != null) head.push(tag('og:url', og.url))
        if (og.siteName != null) head.push(tag('og:site_name', og.siteName))
        if (og.type != null) head.push(tag('og:type', og.type))
        if (og.locale != null) head.push(tag('og:locale', og.locale))
        if (og.images != null && !ogFile) images('og:image', og.images)
      }

      if (md.twitter) {
        const tw = md.twitter as Record<string, unknown>

        if (tw.card != null) head.push(tag('twitter:card', tw.card))
        if (tw.title != null) head.push(tag('twitter:title', tw.title))
        if (tw.description != null) head.push(tag('twitter:description', tw.description))
        if (tw.site != null) head.push(tag('twitter:site', tw.site))
        if (tw.creator != null) head.push(tag('twitter:creator', tw.creator))
        if (tw.images != null && !twitterFile) images('twitter:image', tw.images)
      }

      // Links, not meta: the url search engines should index, and the same
      // page in each other language. A crawler wants them absolute, so they
      // are made so against metadataBase like og:url.
      if (md.alternates) {
        const alt = md.alternates as { canonical?: unknown; languages?: Record<string, unknown> }

        if (alt.canonical != null) head.push(createElement('link', { key: '__canon', rel: 'canonical', href: absolute(alt.canonical, true) }))

        for (const [lang, href] of Object.entries(alt.languages ?? {})) {
          if (href != null) head.push(createElement('link', { key: '__hl_' + lang, rel: 'alternate', hrefLang: lang, href: absolute(href, true) }))
        }
      }

      // icons is links, not meta. A string is one icon; an object names which
      // rel each is for. The ones found in app/ are already in APP_HEAD above,
      // so this is for an app that wants to say it explicitly.
      const links = (rel: string, value: unknown): void => {
        const list = Array.isArray(value) ? value : [value]

        for (const item of list) {
          if (item == null) continue

          const icon = typeof item === 'object' && !(item instanceof URL)
            ? (item as Record<string, unknown>)
            : { url: item }

          head.push(
            createElement('link', {
              key: '__i_' + rel + '_' + String(icon.url).slice(0, 40),
              rel: (icon.rel as string) ?? rel,
              href: absolute(icon.url),
              ...(icon.type ? { type: icon.type } : {}),
              ...(icon.sizes ? { sizes: icon.sizes } : {}),
              ...(icon.media ? { media: icon.media } : {}),
            }),
          )
        }
      }

      if (md.icons != null) {
        const icons = md.icons as Record<string, unknown> | string | unknown[]

        if (typeof icons === 'string' || Array.isArray(icons) || icons instanceof URL) {
          links('icon', icons)
        } else {
          if (icons.icon != null) links('icon', icons.icon)
          if (icons.apple != null) links('apple-touch-icon', icons.apple)
          if (icons.shortcut != null) links('shortcut icon', icons.shortcut)
          if (icons.other != null) links('icon', icons.other)
        }
      }

      // How the app behaves added to an iPhone's home screen - Next's shape.
      // Both capable names: Safari reads the apple- one, Chrome warns about it
      // and reads the plain one, and Next switched between them in a minor.
      if (md.appleWebApp != null && md.appleWebApp !== false) {
        const web = (md.appleWebApp === true ? { capable: true } : md.appleWebApp) as Record<string, unknown>

        if (web.capable) {
          head.push(tag('mobile-web-app-capable', 'yes'))
          head.push(tag('apple-mobile-web-app-capable', 'yes'))
        }

        if (web.title != null) head.push(tag('apple-mobile-web-app-title', web.title))
        if (web.statusBarStyle != null) head.push(tag('apple-mobile-web-app-status-bar-style', web.statusBarStyle))

        if (web.startupImage != null) {
          const startup = Array.isArray(web.startupImage) ? web.startupImage : [web.startupImage]

          for (const item of startup) {
            if (item == null) continue

            const image = typeof item === 'object' && !(item instanceof URL)
              ? (item as Record<string, unknown>)
              : { url: item }

            head.push(
              createElement('link', {
                key: '__s_' + String(image.url).slice(0, 60) + '_' + String(image.media ?? ''),
                rel: 'apple-touch-startup-image',
                href: absolute(image.url),
                ...(image.media ? { media: image.media } : {}),
              }),
            )
          }
        }
      }

      // other is flattened in beside the named keys, because it is a place to put
      // meta tags rather than a meta tag by that name. A key at the top level
      // still renders, except the flat share-card spellings, which were
      // removed: dropped in silence, a page would lose its card and nothing
      // would say so, so it is refused by name instead.
      const structured = new Set(['title', 'description', 'robots', 'metadataBase', 'alternates', 'openGraph', 'twitter', 'icons', 'appleWebApp', 'other'])
      const named = Object.entries(md).filter(([k]) => !structured.has(k))
      const flat = named.find(([k]) => /^(og|twitter):/.test(k))

      if (flat) {
        const [group, field] = flat[0].split(':')

        throw new Error(
          "metadata['" + flat[0] + "'] was removed. Write it as " + (group === 'og' ? 'openGraph' : 'twitter') +
            ': { … } (the ' + field + " field), or keep the tag as it is under other: { '" + flat[0] + "': … }.",
        )
      }
      const extra = Object.entries((md.other ?? {}) as Record<string, unknown>)

      for (const [k, v] of [...named, ...extra]) {
        if (v == null) continue

        if (Array.isArray(v)) {
          for (const item of v) head.push(tag(k, item))
        } else {
          head.push(tag(k, v))
        }
      }
    }


    return head
  }

  // Static metadata - export const metadata on every file of the route -
  // costs nothing to resolve, and is in the shell. A generateMetadata is
  // data: it streams, under its own boundary, like any other read, so the
  // page paints at once and the title arrives when it is ready. Never held
  // up for it. A crawler, which needs the title and the status in what it
  // reads first, is answered once the whole document is ready - see the host.
  if (!metadataStreams(component, layouts)) {
    head.push(...metadataHead(await resolveMetadata(component, props, layouts, metadataParams)))
  } else {
    head.push(
      createElement(
        Suspense,
        { key: '__md', fallback: null },
        createElement(StreamedMetadata as never, {
          load: () => resolveMetadata(component, props, layouts, metadataParams, true),
          render: metadataHead,
        }),
      ),
    )
  }

  // Metadata elements are rendered INSIDE the document tree so React 19 hoists
  // <title>/<meta> into <head> (hoisting only works from within the tree).
  return buildElement(component, props, layouts, loadings, parallelSlots, slotOverrides, head, from, pageKey, bootstrap, params, pathname)
}

/**
 * The shallowest layout this render must actually produce.
 *
 * An interceptor replaces a slot on the layout that declares it. If that layout
 * is one the client already has, a partial render would never reach it and the
 * modal would silently not appear — so the render is widened to include it.
 */
function segmentStart(
  from: number,
  layouts: LayoutEntry[],
  parallelSlots: Record<string, string>,
  slotOverrides: Record<string, SlotOverride>,
): number {
  let start = from

  for (const slot of Object.keys(slotOverrides)) {
    const declared = parallelSlots[slot]
    if (!declared) continue

    const owner = ownerLayoutIndex(declared, layouts)
    if (owner < start) start = owner
  }

  return start
}

/**
 * Run a route's middleware before anything at or below them is rendered.
 *
 * A guard is middleware.ts in a directory: a function that returns nothing and
 * refuses by redirecting or throwing. It exists because a check is not UI, and
 * making it one was the problem — a layout that checks who you are is also a
 * layout that fetches a nav bar, and the two have opposite needs.
 *
 * Layouts are skipped on a partial navigation, which is the whole point of
 * partial navigation, and the client decides how many to skip by naming what
 * it claims to hold. Nothing verifies that claim; nothing can. So a check that
 * lives in a layout is a check the caller can decline. Forcing the layout to
 * run instead makes every navigation pay for its data fetching to re-run a
 * check that costs one query.
 *
 * Guards are not part of that arithmetic. Every render path runs the whole
 * chain, in order, outermost first — a full load, a partial navigation, a
 * revalidation, an interception. There is no marker to forget: the file is the
 * declaration.
 */
let middlewareChains: Record<string, string[]> | null = null

let hostChains: Record<string, string[]> | null = null

/** The params each guarded route's url binds, by the name runHostMiddleware is asked with. */
let hostParamNames: Record<string, string[]> = {}

function boundNames(segments: { type: string; value: string }[] | undefined): string[] {
  return (segments ?? []).filter((segment) => segment.type !== 'static').map((segment) => segment.value)
}

/**
 * Guards the host runs, named by a route.ts and meaningless here.
 *
 * Asked before the engine's own middleware.ts guards, because a host's are the
 * coarser check — a session, a rate limit — and running application code to
 * decide whether application code may run is the wrong way round.
 *
 * It fails CLOSED, and that is the whole of its design. This call reaches
 * another process over a network, so it can time out, be refused, or answer
 * something unparseable — and every one of those is a guarded page rendered to
 * whoever asked, if the absence of a refusal is read as permission. Only a
 * literal true allows.
 */
async function runHostMiddleware(component, props: Record<string, unknown> = {}) {
  if (!hostChains) {
    hostChains = {}

    for (const route of manifest().routes) {
      if (route.hostMiddleware?.length) {
        hostChains[route.component] = route.hostMiddleware
        hostParamNames[route.component] = boundNames(route.segments)
      }
    }

    // Api routes, keyed by module name - the key runRouteMiddleware is asked with.
    for (const api of manifest().apis ?? []) {
      if (api.hostMiddleware?.length) {
        hostChains[api.name] = api.hostMiddleware
        hostParamNames[api.name] = boundNames(api.segments)
      }
    }
  }

  const names = hostChains[component] ?? []

  if (names.length === 0) return

  if (!currentHost) {
    throw new Error(
      'Route ' + component + ' declares host middleware (' + names.join(', ') +
        ') but no host callable is installed, so it cannot be checked.',
    )
  }

  // The page the names are about, as a second argument a host may ignore. The
  // call itself is a POST from this renderer to an endpoint of the backend's,
  // so a middleware reading the request it runs under saw that: a signed-url
  // check verified the endpoint's url and refused every link, and a policy
  // on a route param had no param to bind. The url is the visitor's,
  // the params the route matched - strings only, a catch-all's list joined
  // the way its url spells it. Only the names the route binds: a page's props
  // carry its query beside them, and ?order=8 must not stand in for {order}.
  const page = { url: requestPageUrl(), params: routeParams(props, hostParamNames[component] ?? []) }
  const passed = guardsPassed()
  const asked = JSON.stringify([names, page])

  if (passed?.has(asked)) return

  const answer = await currentHost(HOST_MIDDLEWARE_FN, names, page)

  // Anything other than a literal true. A host answering null, undefined, a
  // string, or an object it happened to build on the way to an error is not
  // saying yes.
  if (answer !== true) {
    throw new Error('Host middleware refused ' + component + ' (' + names.join(', ') + ').')
  }

  passed?.add(asked)
}


/** A route's params as a backend can bind them: every value a string. */
function routeParams(props: Record<string, unknown>, bound: string[]): Record<string, string> {
  const params: Record<string, string> = {}

  for (const name of bound) {
    const value = props[name]

    if (typeof value === 'string') params[name] = value
    else if (Array.isArray(value) && value.every((part) => typeof part === 'string')) params[name] = value.join('/')
  }

  return params
}

/** The params a page's url binds, by its component. */
function pageParamNames(component: string): string[] {
  return boundNames(manifest().routes.find((route) => route.component === component)?.segments)
}

async function runMiddleware(component: string, props: Record<string, unknown> = {}): Promise<void> {
  await runHostMiddleware(component, props)

  // Read from the route table rather than passed in, so every render path is
  // covered by construction and no host has to remember to forward them.
  if (!middlewareChains) {
    middlewareChains = {}

    for (const route of manifest().routes as { component: string; middleware?: string[] }[]) {
      if (route.middleware?.length) middlewareChains[route.component] = route.middleware
    }

    // Api routes too. They are keyed by the module name rather than a
    // component, but the chain above them is the same one the pages beside
    // them run.
    for (const api of (manifest().apis ?? []) as { name: string; middleware?: string[] }[]) {
      if (api.middleware?.length) middlewareChains[api.name] = api.middleware
    }
  }

  const chain = middlewareChains[component] ?? []

  if (chain.length === 0) return

  // Once per request, as the backend's guards above are. A host with a store
  // of built pages asks before it looks in it, and when nothing is stored the
  // render asked again: every middleware.ts ran twice, set its cookies twice
  // and made its calls twice, on every page that was not stored. Keyed by the
  // props as well, and never recorded for a chain that threw.
  const passed = guardsPassed()
  let asked: string | undefined

  try {
    asked = 'middleware.ts ' + component + ' ' + JSON.stringify(props)
  } catch {
    // Props that cannot be written down are simply checked each time.
  }

  if (asked !== undefined && passed?.has(asked)) return

  for (const name of chain) {
    const guard = components[name]

    // A declared guard that is not in the bundle is not "no guard" — it is a
    // check that silently does not happen, which is the same reasoning the
    // host applies when the engine cannot run middleware at all. Currently
    // unreachable, because the chain and the component map come from one
    // discovery pass; it is one refactor away from being reachable, and this
    // is the place that has to fail closed.
    if (!guard) {
      throw new Error(
        'Route middleware ' + name + ' is declared for ' + component + ' but is not in the bundle.',
      )
    }

    // Sequential and awaited, outermost first: an outer guard refusing means
    // the inner one should never have been asked. A directory may declare
    // several as a list - reused checks imported from one place - and they
    // run in the order written, stopping at the first refusal.
    for (const check of Array.isArray(guard) ? guard : [guard]) {
      if (typeof check !== 'function') {
        throw new Error(
          'Route middleware ' + name + ' exports something that is not a function or a list of them.',
        )
      }

      await check(props)
    }
  }

  if (asked !== undefined) passed?.add(asked)
}

// SPA-navigation Flight stream (worker: rsc-stream).
/**
 * Run a route's middleware without rendering anything.
 *
 * For a host serving a page it did not render: a frozen page is read from disk
 * and never touches the engine, so the check has to be asked for. Refusing
 * throws, exactly as it does mid-render.
 */
export async function runRouteMiddleware(component: string, props: Record<string, unknown> = {}): Promise<void> {
  await instrumented()
  applyHost()

  return runMiddleware(component, props)
}

export async function handleRscStream(
  component: string,
  props: Record<string, unknown> = {},
  layouts: LayoutEntry[] = [],
  loadings: string[] = [],
  parallelSlots: Record<string, string> = {},
  slotOverrides: Record<string, SlotOverride> = {},
  from = 0,
  pageKey = '',
  // The url the client hooks answer with. Null for the payload a document
  // served from a pattern shell boots from: the shell did not know its url,
  // and hydration has to agree with the shell. See PathnameProvider.
  pathname: string | null | undefined = undefined,
): Promise<{ stream: ReadableStream; clientChunks: unknown; segmentDepth: number }> {
  await instrumented()
  applyHost()

  // The host proposes how much the client already has; the engine decides what
  // is actually safe to skip and reports back what it rendered.
  const start = segmentStart(from, layouts, parallelSlots, slotOverrides)

  // Before anything below them is rendered, never after.
  await runMiddleware(component, props)

  return {
    stream: renderToReadableStream(
      await renderTree(component, props, layouts, loadings, parallelSlots, slotOverrides, start, pageKey, true, undefined, pathname ?? null),
      { onError: flightOnError },
    ),
    clientChunks: {},
    segmentDepth: start,
  }
}

/**
 * The digest React sends to the client in place of a server error's message.
 *
 * A redirect thrown after the shell has flushed has no header left to travel
 * in — the status line is already sent. React transmits a digest for every
 * server error, in production as well as development, so the destination
 * rides there and the client's boundary performs it.
 *
 * redirectDigest is imported by the generated entry, at the top of this
 * template. An import added to this file instead compiles and bundles without
 * complaint, and then throws at render time against a name that is not there.
 *
 * Returning undefined leaves React's own behaviour alone for everything else.
 */
function flightOnError(error: unknown): string | undefined {
  const digest = redirectDigest(error) ?? notFoundDigest(error)

  // A page kept for everyone that turned out to be not-found.tsx is kept as a 404 is.
  // And the render is told here, where the signal is known to be uncaught.
  if (digest && notFoundDigest(error)) {
    recordNotFound()
    noteNotFoundRow()
  }

  if (digest) return digest

  // In the payload as a failed row, which a page kept for everyone must not
  // be: the browser throws on it and shows a blank page.
  noteRenderFailure()

  // The consumer cancelled: a browser that left mid-stream, a dev reload
  // that dropped the page being rendered. The HTML renderer has always kept
  // quiet about these; the payload renderer printed each one as an error.
  if (cancelledByConsumer(error)) return undefined

  console.error('[rsc-kit]', error)

  return undefined
}

// Initial-load HTML stream + hydration payload (worker: rsc-html-stream).
export async function handleRscHtmlStream(
  component: string,
  props: Record<string, unknown> = {},
  layouts: LayoutEntry[] = [],
  loadings: string[] = [],
  parallelSlots: Record<string, string> = {},
  slotOverrides: Record<string, SlotOverride> = {},
  nonce?: string,
  pageKey = '',
  bootstrap = true,
): Promise<{ htmlStream: ReadableStream; rscPayload?: ReadableStream; clientChunks: unknown }> {
  await instrumented()
  applyHost()
  await runMiddleware(component, props)
  const flight = renderToReadableStream(
    await renderTree(component, props, layouts, loadings, parallelSlots, slotOverrides, 0, pageKey, bootstrap),
    { onError: flightOnError },
  )
  const ssr = await ssrEntry()

  // A page with no runtime hydrates nothing: straight into the HTML.
  if (!bootstrap) {
    const htmlStream = await ssr.handleSsr(flight, nonce, undefined, bootstrap, undefined, requestSearch(), deliveringToCrawler())
    return { htmlStream, clientChunks: {} }
  }

  // One render: the HTML from one copy, and from the other the payload the
  // browser hydrates from, which the host streams into the document - see
  // inlineFlight.ts. It used to be fetched by the browser, and that fetch
  // rendered the whole page again.
  const [forHtml, rscPayload] = flight.tee()
  const htmlStream = await ssr.handleSsr(forHtml, nonce, undefined, bootstrap, undefined, requestSearch(), deliveringToCrawler(), true)
  return { htmlStream, rscPayload, clientChunks: {} }
}

/**
 * A form posted to the page before the page had a runtime.
 *
 * React writes the action's id into the form it emits for a server action,
 * so a browser with no javascript yet - or none at all - posts the fields
 * to the page's own url. The action runs from those fields, exactly as it
 * would have been called, and the page renders afterwards with what it
 * returned as React's form state: a useActionState form shows its result,
 * a redirect() thrown by the action leaves through the scope the way a
 * page's would, and a cookie it set is on the answer.
 */
/**
 * The ids a form post names for React's decodeAction: \`$ACTION_ID_<id>\`
 * for an action with nothing bound, and \`$ACTION_REF_<n>\` beside the
 * metadata in \`$ACTION_<n>:0\` for one bound to arguments. An entry whose
 * metadata is not readable names an id nothing registered.
 */
function formActionIds(formData: FormData): string[] {
  const ids: string[] = []

  for (const key of new Set(formData.keys())) {
    if (key.startsWith('$ACTION_ID_')) {
      ids.push(key.slice('$ACTION_ID_'.length))
    } else if (key.startsWith('$ACTION_REF_')) {
      let id: unknown

      try {
        id = JSON.parse(String(formData.get('$ACTION_' + key.slice('$ACTION_REF_'.length) + ':0'))).id
      } catch {
        id = null
      }

      ids.push(typeof id === 'string' ? id : '')
    }
  }

  return ids
}

export async function handleRscFormPost(
  component: string,
  props: Record<string, unknown> = {},
  layouts: LayoutEntry[] = [],
  loadings: string[] = [],
  parallelSlots: Record<string, string> = {},
  slotOverrides: Record<string, SlotOverride> = {},
  nonce?: string,
  pageKey = '',
  bootstrap = true,
  formData: FormData = new FormData(),
): Promise<{ htmlStream: ReadableStream; limit?: number | null }> {
  await instrumented()
  applyHost()
  await runMiddleware(component, props)

  // A <Honeypot /> filled in is a bot: the page renders as though the post
  // never happened, and the action is not run. Taken out either way, so a
  // person's post reaches the action as their fields alone.
  const caught = sprungForm(formData)

  // Every id the form names must be one the build registered, as on the
  // action endpoint - see knownAction(). React's decoder loads whatever an
  // id names and keeps the last: <module>#toString found Object's own, and
  // it was called with the form. Throws unknownAction, which is a 404.
  if (!caught) for (const id of formActionIds(formData)) refuseElsewhere(id, await knownAction(id), component)

  // The function the form named, bound to what it posted. Nothing named -
  // a plain form posted here by mistake - and the page simply renders.
  const action = caught ? null : await decodeAction(formData)
  let formState: unknown
  let limit: number | null | undefined

  if (action) {
    let result: unknown

    // A refusal is in the result, as it is to the same action called with a
    // runtime. An action, so its host calls go alone - see inAction(). The page
    // rendered after it is not, and batches as any render does.
    markAction(true)

    try {
      result = await action()
    } finally {
      markAction(false)
    }

    limit = limitOf(result)
    formState = await decodeFormState(result, formData)
  }

  const flight = renderToReadableStream(
    await renderTree(component, props, layouts, loadings, parallelSlots, slotOverrides, 0, pageKey, bootstrap),
    { onError: flightOnError },
  )
  const ssr = await ssrEntry()
  // Whole: a form posted to the page's url came from a browser with no
  // runtime, and a boundary swapped in by script may never be swapped there.
  const htmlStream = await ssr.handleSsr(flight, nonce, undefined, bootstrap, formState, requestSearch(), true)

  return { htmlStream, limit }
}

/**
 * Finish a shell that was frozen at build time.
 *
 * The render is an ordinary one — real host, real data, middleware included —
 * and the postponed state decides what of it actually reaches the wire. React
 * skips everything the shell already emitted and writes only the boundaries it
 * could not finish then.
 *
 * bootstrap is deliberately false. The shell shipped the bootstrap script; a
 * second one would boot the client runtime twice.
 */
export async function handleRscResume(
  component: string,
  props: Record<string, unknown> = {},
  layouts: LayoutEntry[] = [],
  loadings: string[] = [],
  parallelSlots: Record<string, string> = {},
  slotOverrides: Record<string, SlotOverride> = {},
  postponed: unknown = null,
  nonce?: string,
  pageKey = '',
  // The request's url, for the hooks: a pattern shell is keyed with none,
  // and the holes it leaves are still rendered for a real url. A breadcrumb
  // in one streamed empty and the client, knowing the url, disagreed on
  // every document load.
  pathname: string | null | undefined = undefined,
  // The real params, for the holes. The props argument is the shape the
  // shell was frozen with - a placeholder per param for a pattern shell -
  // because the tree above the holes has to be the one React postponed.
  // The values go here, where a component that awaits them is inside a
  // hole by construction: at build the params never settled, so anything
  // reading them was postponed.
  params?: Record<string, string>,
): Promise<{ htmlStream: ReadableStream }> {
  await instrumented()
  applyHost()
  await runMiddleware(component, params ?? props)

  // The tree must be shaped exactly as it was when the shell was frozen, or
  // React cannot line the resumed segments up with the slots left for them:
  //
  //   Couldn't find all resumable slots by key/index during replaying.
  //   The tree doesn't match so React will fallback to client rendering.
  //
  // Hence \`true\` here rather than false. It reads like it would emit a second
  // bootstrap script, and it does not — resume() takes no bootstrap content at
  // all, so the shell's remains the only one. What this flag actually decides
  // is whether the tree carries its SegmentBoundary, and the shell's did.
  const flight = renderToReadableStream(
    await renderTree(
      component,
      props,
      layouts,
      loadings,
      parallelSlots,
      slotOverrides,
      0,
      pageKey,
      true,
      params ? Promise.resolve(params) : undefined,
      // A pattern shell was rendered for no url, and the holes that resume
      // it render the same way: a breadcrumb in one would otherwise be
      // rendered here for the url and hydrated against a payload that, like
      // the shell, does not know it. The browser fills it in.
      pageKey === '' ? null : pathname,
      // The metadata is the real params' too. A generateMetadata streams
      // under its own boundary, which the pattern probe left as a hole; this
      // is what fills it, with the page's real title.
      undefined,
    ),
    { onError: flightOnError },
  )

  const ssr = await ssrEntry()
  // Whether React could replay the recorded tree at all. A bundler that
  // merges scopes renames components, and a name is how React matches a
  // slot: the same page, built once and bundled again - which is what
  // bun build --compile does - has different names at runtime than the
  // shell recorded. Reported so the host can stop resuming this shell and
  // render the page whole, rather than serving one whose holes are all
  // client-rendered. Set before the stream ends, because that is when
  // React reports it.
  let replayFailed = false
  // The holes for the HTML, and the payload the browser hydrates from, from
  // the same render.
  const [forHtml, rscPayload] = flight.tee()
  const htmlStream = await ssr.handleSsrResume(
    forHtml,
    postponed,
    nonce,
    () => {
      replayFailed = true
    },
    requestSearch(),
  )

  return { htmlStream, replayed: () => !replayFailed, rscPayload }
}

// Server action (worker: rsc-action).
/** The page an action was invoked from, so what it invalidated can be rendered. */
interface PageContext {
  component: string
  props: Record<string, unknown>
  /** The page's url, as the host matched it: the key a navigation to it renders under. */
  url?: string
  /** The page's whole url, query string included: what its re-render reads through searchParams(). */
  href?: string
  layouts: LayoutEntry[]
  loadings: string[]
  parallelSlots: Record<string, string>
  /**
   * The sections this route declares, which is what bounds a revalidate:
   * the ones beside the page, then the ones beside each of its layouts,
   * nearest first, so the first of a name is the one a refresh renders.
   *
   * Optional only because a host built against an older manifest may not send
   * it; absent, no named section can be revalidated at all. Refusing is the
   * safe reading — the alternative is the registry, which holds every section
   * in the app.
   */
  sections?: string[]
}

/**
 * Render one thing an action said it invalidated.
 *
 *   'all'   the whole document, layouts included
 *   'page'  everything below the layouts, which stay as they are
 *   <slot>  a single parallel slot, by the name its directory gave it
 *
 * A slot is the only unit smaller than a page the server can name, which is
 * why two tables have to be slots to be refreshed apart from each other.
 */
/** What renderRevalidated answers for a region the calling page does not have. */
const SKIPPED = Symbol('rsc-kit.revalidate-skipped')

/** Whether any page in the app has a section or slot by this name. */
function regionOfSomePage(target: string): boolean {
  return manifest().routes.some((route: any) =>
    (route.sections ?? []).some((name: string) => name.split('/').pop() === target + '.section') ||
    Object.hasOwn(route.slots ?? {}, target),
  )
}

async function renderRevalidated(target: string, page: PageContext, skipElsewhere = false, guarded = false): Promise<unknown> {
  // Every target below 'all' renders without the layout chain above it, which
  // is the same skip a navigation performs and needs the same guard run -
  // unless the caller has just run it for this request.
  if (!guarded) await runMiddleware(page.component, page.props)

  if (target === 'all' || target === 'page') {
    // Keyed by the page's url, as a navigation to it is: the tree replaces
    // the one on screen in place only if it has the same shape, and the
    // key decides the shape.
    return renderTree(
      page.component,
      page.props,
      page.layouts,
      page.loadings,
      page.parallelSlots,
      {},
      target === 'all' ? 0 : page.layouts.length,
      page.url ?? '',
    )
  }

  // A named region first: it is the lighter of the two, and the one a page
  // reaches for when it only wants part of itself refreshed.
  //
  // Scoped to the sections this route declares. The registry is a module-level
  // map keyed by name, and the generated entry imports every component in the
  // app eagerly, so a name-keyed registry holds every section in the app by the
  // time a request arrives — and two pages may legitimately both call theirs
  // 'stats', where the last one loaded wins.
  //
  // So the target is resolved through the module this route declares, not
  // through a shared map: the manifest says which section files belong to this
  // page, the components map turns one into its module, and section() left the
  // unwrapped component on the export. Identity, rather than string matching.
  //
  // Read from the manifest rather than from the message. The host is not the
  // adversary here, but the route table is build-time truth and already in this
  // bundle, so there is no reason to depend on a field a host has to remember
  // to send — one that forgot would be silently unprotected.
  const owner = manifest().routes.find((route: any) => route.component === page.component)
  const declared: string[] = owner?.sections ?? page.sections ?? []

  // A target of orders names the file app/ledger/orders.section. Matched on
  // that stem, so a target cannot reach a sibling by suffix.
  const path = declared.find((name: string) => name.split('/').pop() === target + '.section')
  const Section = path ? sectionComponent(components[path]) : undefined

  // No throw here: the target may be a slot, which the branch below resolves.
  // A name that is a section of some *other* page simply does not match, falls
  // through, and is refused there — where the error can name both kinds.

  if (Section) {
    // The component, not the wrapper section() returned. The client replaces
    // what is inside the boundary, so sending the wrapper would nest a new
    // boundary inside the old one on every refresh.
    //
    // With the props its page renders with: the page's params, awaitable and
    // through its schema, and its searchParams. page.props is what the host
    // bound from the url - { id: '7' } - and handed over as it was, a section
    // reading { params } got nothing and threw, on every refresh of every
    // section that reads them, which is why a refresh from a host crashed
    // where the same section rendered by its page did not.
    const schemas = urlSchemas[page.component]
    const props = {
      params: checkedParams(schemas, Promise.resolve(page.props)),
      searchParams: checkedSearchParams(schemas, pageSearchParams()),
    }

    notePageProps(props)

    return createElement(Section, props)
  }

  // hasOwn, so a target of __proto__ or constructor names nothing.
  const slotComponent = Object.hasOwn(page.parallelSlots, target)
    ? page.parallelSlots[target]
    : undefined

  // A region of another page. An action names what it changed, not where
  // it was called from - a backend's above all, which cannot know - so a
  // region the calling page does not show is nothing to refresh here. A name
  // no page has is still a mistake, and refused below.
  if (!slotComponent && skipElsewhere && regionOfSomePage(target)) return SKIPPED

  if (!slotComponent) {
    throw new Error(
      'Cannot revalidate ' + target + ': no section or slot of this page by that name. ' +
        'Sections: ' +
        (declared.map((n: string) => n.split('/').pop()!.replace('.section', '')).join(', ') ||
          'none') +
        '. Slots: ' +
        (Object.keys(page.parallelSlots).join(', ') || 'none'),
    )
  }

  const SlotComp = components[slotComponent]

  if (!SlotComp) throw new Error('The route table names ' + slotComponent + ', which this build does not have. Rebuild, and restart the renderer.')

  return createElement(SlotComp, {
    params: Promise.resolve(page.props),
    searchParams: pageSearchParams(),
  })
}

/**
 * Answer one read.
 *
 * Only functions declared with query() are reachable. The id comes off the url,
 * and every registered server action has one — without the mark, this address
 * would invoke mutations over GET, for anyone who can fetch it.
 */
export async function handleQuery(
  id: string,
  args: string,
  page: string,
  report?: (error: unknown) => string,
): Promise<
  | { stream: ReadableStream; cacheControl: string }
  | { status: number; message: string; errors?: Record<string, string[]>; refusal?: unknown }
  | null
> {
  await instrumented()
  applyHost()

  let fn: unknown

  try {
    fn = await loadServerAction(id)
  } catch {
    return null
  }

  // Null for both, deliberately. Saying "that exists but is not a query" tells
  // whoever is probing this endpoint which ids are real actions, and the ids
  // are stable across a build.
  if (!isQuery(fn)) return null

  // And null for a read nobody declared, as an action is answered - see
  // refuseUndeclared().
  // And null for one the page it was asked of does not read: a read is as
  // guarded as its page, and another page's url would otherwise be a way
  // past that page's middleware. See refuseElsewhere().
  try {
    refuseUndeclared(id, fn)
    refuseElsewhere(id, fn, page)
  } catch {
    return null
  }

  const decoded = (await decodeReply(args)) as unknown[]

  // Awaited here rather than handed to the renderer as a promise, so a refusal
  // is still a status line rather than an error row inside a 200. React strips
  // a thrown message in production, so a query that rejected mid-stream would
  // reach the browser as "an error occurred" with the fields gone.
  let result: unknown

  try {
    result = await (fn as (...a: unknown[]) => unknown)(...decoded)
  } catch (error) {
    if (isQueryValidationError(error)) {
      return { status: 422, errors: error.errors, message: error.message }
    }

    // Turned away rather than failed, and said with the status a page would
    // have answered: signed out, not allowed, nothing there, or a refusal the
    // backend gave a status of its own. Each message was written to be seen;
    // as a 500 it was "Query failed." and a fetcher could not tell a 429 to
    // wait from a broken server.
    const turnedAway = queryRefusal(error)

    if (turnedAway) return turnedAway

    return { status: 500, message: report ? report(error) : 'Query failed.' }
  }

  return {
    stream: renderToReadableStream(result, {
      onError: (error: unknown) => (report ? report(error) : 'Query failed.'),
    }),
    cacheControl: queryCacheControl(fn),
  }
}

/**
 * The action an id names, or a 404. The build's table is a plain object and a
 * module is one too, so an id spelt toString#constructor found a function -
 * Object's own - and it was called with the visitor's arguments; an id that
 * found nothing was a 500. Only what the build registered as a server
 * reference, under this id, is an action.
 */
async function knownAction(actionId: string): Promise<(...args: unknown[]) => unknown> {
  let found: unknown

  try {
    found = await loadServerAction(actionId)
  } catch {
    found = null
  }

  const reference = found as { $$typeof?: symbol; $$id?: string } | null

  if (typeof found !== 'function' || reference?.$$typeof !== Symbol.for('react.server.reference') || reference.$$id !== actionId) {
    throw Object.assign(new Error('Unknown server action'), { unknownAction: true })
  }

  refuseUndeclared(actionId, found)

  return found as (...args: unknown[]) => unknown
}

/**
 * An action is posted to the page that shows it, and answered only there: one
 * the page's files never reach is answered as one nobody registered. Without
 * this, posting an admin action to a public page's url would pass that page's
 * middleware instead of the admin's - and whatever guards /admin in front of
 * the app. The engine's own actions are every page's. See actionRoutes.ts.
 */
function refuseElsewhere(actionId: string, action: unknown, page: string): void {
  if (actionAllowedOn(__actionRoutes, page, actionId) || actionStanding(action as never) === 'engine') return

  console.warn('[rsc-kit] ' + actionId + ' was called at a page that does not show it (' + (page || 'no route') + '), and was answered as unknown.')

  throw Object.assign(new Error('Unknown server action'), { unknownAction: true })
}

const saidUndeclared = new Set<string>()

/**
 * An action that is neither guarded nor public is answered as one that does
 * not exist (action.ts, ActionStanding). Every export of a "use server"
 * module is reachable, and one nobody declared is most often a helper
 * exported for a sibling file - getSession(id), callable by anyone. The build
 * refuses it first; this is for a bundle that got past the build some other
 * way. Unknown rather than forbidden, so the answer says nothing about which
 * ids are real. The server log names it once.
 */
function inlineAdvice(actionId: string): string {
  return actionId.includes('#$$hoist_')
    ? ' It is an inline "use server" function, which cannot say who may call it: move it into a "use server" module, ' +
        'built from an action client, and pass what it closed over with .bind() and .args(schema).'
    : ''
}

function refuseUndeclared(actionId: string, fn: unknown): void {
  if (actionStanding(fn) !== 'undeclared') return

  if (!saidUndeclared.has(actionId)) {
    saidUndeclared.add(actionId)
    console.error(
      '[rsc-kit] ' + actionId + ' was called and is not declared an action, so it was answered as unknown. ' +
        'Build it from an action client: with a check (.use), or .public() if anyone may call it. Or stop exporting it.' +
        inlineAdvice(actionId),
    )
  }

  // In development, the developer is the caller: thrown as a failure, it
  // reaches the browser's error overlay with what to do (devActionError.ts).
  if (import.meta.env?.DEV) {
    throw new Error(
      actionId + ' is not declared an action. Every export of a "use server" module is a public endpoint: ' +
        'build it from an action client with a check (.use), or .public() if anyone may call it, or stop exporting it.' +
        inlineAdvice(actionId),
    )
  }

  throw Object.assign(new Error('Unknown server action'), { unknownAction: true })
}

export async function handleAction(
  actionId: string,
  body: string | FormData | Uint8Array,
  contentType = 'text/plain',
  page?: PageContext,
  takeRevalidated?: () => string[],
): Promise<{ stream: ReadableStream; limit?: number | null }> {
  await instrumented()
  applyHost()

  // Every body arrives as bytes on its own socket frame — an upload because it
  // has to, the rest because the transport does not special-case them. What
  // differs is what they decode to: multipart is FormData, everything else is
  // the text encodeReply produced.
  //
  // Treating only multipart as bytes and leaving the rest empty is a silent
  // failure: the action runs with no arguments at all.
  let decodable: string | FormData

  if (typeof body === 'string') {
    decodable = body
  } else if (contentType.includes('multipart/form-data')) {
    decodable = await new Response(body, { headers: { 'Content-Type': contentType } }).formData()
  } else {
    decodable = new TextDecoder().decode(body)
  }

  // Checked before decoding, because React's decoder does not fail cleanly on
  // a malformed payload: the parse error is raised inside a chunk nobody
  // awaits, so the promise decodeReply returned never settles. The caller
  // cannot catch that — no try/catch anywhere sees it — and the request hangs
  // while the rejection escapes. On Node, whose default is to exit on an
  // unhandled rejection, that is the whole process, reachable by anyone who
  // can post to the action endpoint.
  //
  // A reply that is not multipart is the JSON model encodeReply produced, so
  // parsing it is both the check and the whole of it.
  if (typeof decodable === 'string') {
    try {
      JSON.parse(decodable)
    } catch {
      throw new Error('Malformed server action body: expected the payload encodeReply produces.')
    }
  }

  const args = (await decodeReply(decodable)) as unknown[]
  const action = await knownAction(actionId)

  refuseElsewhere(actionId, action, page?.component ?? '')

  // The page it was posted from, for the backend's guards on the action - see
  // postedFrom(). Its url as the page's own guards were shown it: on the
  // visitor's host, the query string included, since a signature is in it.
  // Set before a check as well as a run: a check runs the action's guards.
  markAction(true)
  postedFrom(page?.href ? { url: (await withUrl(page.href, async () => requestPageUrl())) ?? page.href, params: routeParams(page.props, pageParamNames(page.component)) } : null)

  // A check, not a submit: <Form> asking whether the fields it names would
  // pass, before anyone presses the button. The action's guards and validation run; its body never does,
  // and nothing is revalidated, because nothing was written.
  //
  // The mark rides in the form's own data rather than a header beside it, so
  // nothing can deliver the call without it. A header set for the next call
  // is missed by a call React sends a tick later, and a check that arrived
  // unmarked would be a submit.
  // A <Honeypot /> filled in is a bot. Answered as a success that did
  // nothing - no error, no fields, nothing revalidated - so the reply tells
  // it nothing, and the action never runs. The trap is taken out of every
  // other form, so the action sees only the fields a person filled in.
  const caught = sprung(args)
  const checking = checkOf(args)

  if (caught && !checking) {
    return { stream: renderToReadableStream(undefined, { onError: flightOnError }) }
  }

  if (checking) {
    return { stream: renderToReadableStream({ __rscChecked: await checkOnly(action, args, checking) }, { onError: flightOnError }) }
  }

  // A query reached the ACTION endpoint, which means it was called directly
  // rather than through fetchQuery — so it went out as a POST and none of the
  // reasons it was marked a read apply to it. It still works, which is the
  // problem: nothing else would ever mention it. Only in development, and only
  // a warning, because the call is not wrong, just not what was asked for.
  if (isQuery(action) && import.meta.env?.DEV) {
    console.warn(
      '[rsc-kit] ' + actionId + ' is a query but was called directly, so it was sent as a POST. ' +
        'Call it through fetchQuery() to send a GET.',
    )
  }

  // Every action answers with an ActionResult and keeps its refusals in it:
  // one built on createActionClient() catches its own, a backend stub's
  // hostAction() catches the backend's. What is thrown here is a failure, or
  // a redirect, and leaves as one.
  let result: unknown

  try {
    result = await (action as (...a: unknown[]) => unknown)(...args)
  } finally {
    // What re-renders next is the page, not the action: its reads are its own.
    postedFrom(null)
    markAction(false)
  }

  // Read after the action has run: what it invalidated is only known once its
  // host calls have been made. Rendering here rather than telling the browser
  // to ask is the whole point — the answer carries what went stale with it.
  const targets = takeRevalidated?.() ?? []

  // A refusal with status 429: the host answers it as one - see limitOf().
  const limit = limitOf(result)

  // flightOnError on both, as on every other render: it is what turns a
  // redirect() or notFound() into the digest the client's boundaries read.
  // Without it a re-render that reached a redirect inside a Suspense
  // boundary - the old address of a page the action just renamed - sent an
  // anonymous error, and the boundary showed the error page instead of
  // following it.
  if (targets.length === 0 || !page) {
    return { stream: renderToReadableStream(result, { onError: flightOnError }), limit }
  }

  // The render is of the world after the write. Everything cache() answered
  // before it - the agent the middleware loaded, the settings the action
  // read to compare - was true before the write, and the sidebar rendered
  // from those memos still showed the old name after a rename.
  forgetCached()

  // For the page's url, not the POST's: the page's query string is what its
  // searchParams prop and searchParams() read, and the POST has none. A slot
  // on ?c=25 re-rendered after a message came back as a new chat. The whole
  // render runs inside, because server components execute as the stream is
  // produced, not when the tree is built.
  const render = async () => {
    const revalidated: Record<string, unknown> = {}

    for (const target of targets) {
      const tree = await renderRevalidated(target, page, true)

      if (tree !== SKIPPED) revalidated[target] = tree
    }

    // Marked, so an action whose own result happens to be an object with a
    // 'result' key is not mistaken for this envelope.
    return { stream: renderToReadableStream({ __rscRevalidated: revalidated, result }, { onError: flightOnError }), limit }
  }

  return page.href ? await withUrl(page.href, render) : await render()
}

/**
 * How long a generateMetadata gets to answer during the pattern probe before
 * it is taken to have awaited the params, which never settle there.
 *
 * Not zero: a function that awaits nothing of the request still crosses a
 * microtask or two. Anything still pending after this has read the params or
 * reached for the host - both are the page's data, and neither is in a shell.
 */
const METADATA_PROBE_GRACE_MS = 20

const METADATA_POSTPONED = Symbol('metadata postponed')

/**
 * For each of openGraph and twitter, how deep the segment that supplied the
 * merged object is, and whether it exports images - the other half of the
 * comparison a share image file is held to. Beside the metadata rather than
 * inside it, so the object a page's tags are rendered from stays only what
 * the app wrote.
 */
type ImageSources = { openGraph?: { depth: number; exports: boolean }; twitter?: { depth: number; exports: boolean } }

const imageSources = new WeakMap<object, ImageSources>()

export async function resolveMetadata(
  component: string,
  props: Record<string, unknown> = {},
  layouts: LayoutEntry[] = [],
  // The page's own params promise, when the caller has one. During the
  // pattern probe it never settles - see handleRscPprShell.
  params?: Promise<Record<string, unknown>>,
  // Rendered under its own boundary: no grace to race. A generateMetadata
  // waiting on params that never settle - the build's pattern probe - is a
  // hole like any other read, filled per request with the real title,
  // instead of an empty one frozen into the shell.
  streamed = false,
): Promise<Record<string, unknown> | null> {
  await instrumented()

  const pageEntry = metadataMap[component]

  // What a route file declares, static or generated. A generateMetadata is
  // given the same awaitables the page receives - and, during the pattern
  // probe, params that never settle and a moment: one that answers did not
  // need them and is the shell's; one still pending did, and is left out.
  // A shell for a route that listed no urls is rendered for the pattern, and
  // a title read from the params would be read from the placeholder the
  // build invented: a port's training-sessions/[id] shell said "Training
  // Session" over a payload for /new that said "New Training Session". Next
  // treats params as dynamic under PPR and postpones the metadata. The host
  // puts the real title in when it serves the shell for a url, and the
  // client's DocumentTitle sets it again after hydration.
  const declared = async (entry: (typeof metadataMap)[string] | undefined): Promise<Record<string, unknown>> => {
    if (!entry) return {}

    if (!entry.generate) return entry.static ? { ...entry.static } : {}

    // Through the page's own schemas, as the page gets them: a params schema
    // that refuses the url is that url's 404, and generateMetadata ran first
    // with the raw value - "boardroom" where the type said TrackId - and threw
    // on a lookup the page itself would never have made.
    const schemas = urlSchemas[component]
    const generated = entry.generate({
      params: checkedParams(schemas, params ?? Promise.resolve(props)),
      searchParams: checkedSearchParams(schemas, pageSearchParams()),
    })

    const settled = params && !streamed
      ? await Promise.race([
          Promise.resolve(generated),
          new Promise<typeof METADATA_POSTPONED>((resolve) =>
            setTimeout(() => resolve(METADATA_POSTPONED), METADATA_PROBE_GRACE_MS),
          ),
        ])
      : await generated

    return settled === METADATA_POSTPONED ? {} : ((settled as Record<string, unknown> | undefined) ?? {})
  }

  // Layouts too, outer to inner: Next runs a layout's generateMetadata, and
  // a port had the category's title in its layout - which rendered as the
  // site's name on every category page until this read it.
  const layoutMeta = await Promise.all(layouts.map((l) => declared(metadataMap[l.component])))
  const page = await declared(pageEntry)

  // Non-title metadata: layout defaults (outer→inner), page overrides.
  //
  // other merges per key rather than being replaced, so a page adding one
  // custom tag keeps the ones its layout set. Assigning it like any other key
  // would mean a root layout's theme-color disappearing from every page that
  // happened to declare one of its own.
  const merged: Record<string, unknown> = {}
  const other: Record<string, unknown> = {}
  const sources: ImageSources = {}

  const take = (from: Record<string, unknown>, depth: number) => {
    for (const [k, v] of Object.entries(from)) {
      if (k === 'title') continue
      if (k === 'other') Object.assign(other, v as Record<string, unknown>)
      // A base read from an unset variable is no base, not one that takes
      // away the base a layout above set.
      else if (k === 'metadataBase' && (v == null || v === '')) continue
      else merged[k] = v

      // openGraph and twitter are replaced whole by a nearer segment's, so
      // whichever segment took them last is the one whose images - or lack of
      // them - the merged object carries. That segment's depth is what a file
      // in app/ is weighed against; see shareImages.ts.
      if (k === 'openGraph' || k === 'twitter') {
        sources[k] = { depth, exports: typeof v === 'object' && v !== null && (v as { images?: unknown }).images != null }
      }
    }
  }

  layoutMeta.forEach((m, i) => take(m, depthOf(folderOf(layouts[i].component))))

  take(page, depthOf(folderOf(component)))

  if (Object.keys(other).length > 0) merged.other = other

  // Title: the page's, or the nearest layout's own string or default - and
  // then the nearest template ABOVE whichever supplied it, as Next applies a
  // layout's template to the titles of the segments below it. A layout's
  // title used to stop the walk before any template: a category named in
  // its layout lost the site's suffix every page had.
  let title: string | undefined = typeof page.title === 'string' ? page.title : undefined
  for (let i = layouts.length - 1; i >= 0; i--) {
    const lt = layoutMeta[i]?.title as
      | string | { template?: string; default?: string } | undefined

    if (title == null) {
      if (lt && typeof lt === 'object' && lt.default) title = lt.default
      else if (typeof lt === 'string') title = lt

      continue
    }

    if (lt && typeof lt === 'object' && lt.template) { title = lt.template.replace('%s', title); break }
  }
  if (title != null) merged.title = title

  if (Object.keys(merged).length === 0) return null

  imageSources.set(merged, sources)

  return merged
}

// The name a host call was made with, so the build can say rpc("getUser")
// rather than "this page reached for the host" and leave you to find which.
function hostCallName(args: unknown[]): string {
  return typeof args[0] === 'string' ? 'rpc(' + JSON.stringify(args[0]) + ')' : 'rpc()'
}

// Buffered render (worker: rsc / rscWithoutCallbacks — used at prerender time).
export async function handleRsc(
  component: string,
  props: Record<string, unknown> = {},
  _callbackSocket: string | null = null,
  layouts: LayoutEntry[] = [],
  loadings: string[] = [],
  parallelSlots: Record<string, string> = {},
  from = 0,
  pageKey = '',
  bootstrap = true,
  canReachHost = true,
): Promise<{ body: string; rscPayload: string; clientChunks: unknown; usedDynamicApis: boolean; dynamicBecause: string[]; clientComponents: string[]; serverReferences: boolean }> {
  await instrumented()
  applyHost()

  // A build renders this with no host installed, so every rpc() has to suspend
  // rather than answer — which is what marks the page as needing a request.
  // Without the probe those calls found no host at all, and the page was
  // frozen holding whatever undefined rendered to.
  //
  // Defaults to true because the other caller is an interception, which runs
  // at request time with a real host and must not be probed.
  let usedDynamicApis = false
  const hostCalls: string[] = []

  const needsVisitor = (said: string, build = false): Promise<never> => {
    usedDynamicApis = true

    if (!hostCalls.includes(said)) hostCalls.push(said)

    // This render is read to its end, and one that waits for ever has none. A
    // call the backend says needs a visitor only now - the shell probe found
    // none, so it was not made there - fails instead: the page is not stored.
    return build
      ? Promise.reject(new Error(said + ' needs a visitor, and a build has none'))
      : new Promise<never>(() => {})
  }

  const probe = (...args: unknown[]): Promise<unknown> =>
    buildAnswerer() ? answerAtBuild(args, (said) => needsVisitor(said, true)) : needsVisitor(hostCallName(args))

  // Not a generic arrow function: this file is generated as .tsx, where <T>
  // parses as JSX and the build fails on a tag it cannot close.
  const runWith = canReachHost
    ? (fn: () => Promise<unknown>) => fn()
    : (fn: () => Promise<unknown>) => probeHost.run(probe, fn)

  // renderTree (not bare buildElement) so the prerendered Flight payload carries
  // the same <title>/<meta> elements the live SPA payload does.
  const tree = await runWith(() =>
    renderTree(component, props, layouts, loadings, parallelSlots, {}, from, pageKey, bootstrap),
  )

  const flight = renderToReadableStream(tree, { onError: flightOnError })
  const [forHtml, forPayload] = flight.tee()
  const rscPayload = await new Response(forPayload).text()
  const ssr = await ssrEntry()
  const htmlStream = await ssr.handleSsr(forHtml, undefined, undefined, bootstrap)
  const body = await new Response(htmlStream).text()

  return {
    body,
    rscPayload,
    clientChunks: {},
    usedDynamicApis,
    dynamicBecause: hostCalls,
    // Client reference rows name the components the browser has to run. Shipping
    // no runtime would leave them as inert markup, so the host refuses — and
    // says which components forced the decision, since they are usually in a
    // shared layout rather than the page itself.
    clientComponents: clientReferenceNames(rscPayload),
    serverReferences: hasServerReference(rscPayload),
  }
}

/**
 * Names of the client components a payload references.
 *
 * A row reads 1:I["<module>",[],"Name",1]; the fourth quoted field is the
 * export. Parsed by splitting rather than matching, because this function is
 * emitted into a template literal where a regex would need double escaping.
 */
export function clientReferenceNames(payload: string): string[] {
  const names = new Set<string>()

  // A string React has already sent is referenced by row - "$1" for the
  // string in row 1 - rather than repeated. The export name of a client
  // reference is exactly the kind of string that repeats, so it arrives that
  // way and has to be looked up, or the refusal names a component "$1".
  const strings = new Map<string, string>()

  // Row ids are hexadecimal: row 26 is "1a", referenced as "$1a". Matched
  // as decimal, every reference past row 9 stayed unresolved, read as an
  // app's client component, and a page with nothing interactive on it
  // shipped the whole runtime.
  for (const line of payload.split('\\n')) {
    const match = /^([0-9a-f]+):"(.*)"$/.exec(line)
    if (match) strings.set('$' + match[1], match[2]!)
  }

  for (const row of payload.split(':I[').slice(1)) {
    const name = row.split('"')[3]
    if (name) names.add(strings.get(name) ?? name)
  }

  return [...names]
}

/**
 * Whether the payload carries a server reference - an action handed to a
 * form or a client component. A row of {"id":"...","bound":...} is one,
 * however it is pointed at ($F for a function prop, $h for a form action).
 * A page with one needs the runtime to submit it.
 */
export function hasServerReference(payload: string): boolean {
  // Hexadecimal row ids, as above: a server reference in row 1a was missed,
  // and its page stored without the runtime its form needs.
  return /^[0-9a-f]+:\\{"id":"[^"]+","bound":/m.test(payload)
}

// Flight payload only (worker: rsc-payload — build-time).
//
// The segment variant of a prerendered route needs the payload and nothing
// else. handleRsc also renders the HTML, which for that variant is built and
// thrown away — a whole SSR pass per route for output nobody reads.
/**
 * Render one thing on its own, for a client asking to refresh it.
 *
 * The same targets an action can mark. This is the path for a refresh nobody
 * mutated anything to earn — a button, a poll, a websocket saying the orders
 * table moved.
 */
export async function handleRscRevalidate(
  target: string,
  page: PageContext,
  share?: string,
): Promise<{ rscPayload: string }> {
  await instrumented()
  applyHost()

  // A shared section, asked for because of a change: this tab's guards run
  // on its own request, and then the render for that change - done once,
  // for whichever tab asked first - answers it.
  //
  // As nobody, as a page kept for everyone is: no cookie on its host calls,
  // so it cannot show the first visitor's session to every tab after them.
  // One that read the visitor anyway, or failed, is not shared: the tab
  // renders its own, and so does every tab asking for that section after it.
  const sharing = share && sharedSection(target, page) && !notShared.has(page.component + ' ' + target)

  if (sharing) {
    await runMiddleware(page.component, page.props)

    const rscPayload = await shareRender(page.component + ' ' + target + ' ' + share, async () => {
      const rendered = await renderedAsNobody(async () =>
        new Response(renderToReadableStream(await renderRevalidated(target, page, false, true), { onError: flightOnError })).text(),
      )
      const { value, failed } = rendered
      // connection() reads nothing of the visitor - it says "not at build",
      // which a render per change is not, and every section's refreshOn
      // wrapper calls it. Headers, cookies, the session are what can differ.
      const read = rendered.read.filter((entry) => !entry.startsWith('connection()'))

      if (read.length > 0 || failed) {
        if (read.length > 0 && !notShared.has(page.component + ' ' + target)) {
          console.warn('[rsc-kit] ' + target + '.section is shared, and its render read the visitor (' + read[0] + '): each tab renders its own.')
        }

        if (read.length > 0) notShared.add(page.component + ' ' + target)

        throw NOT_SHARED
      }

      return value
    }).catch((error: unknown) => {
      if (error === NOT_SHARED) return null

      throw error
    })

    if (rscPayload !== null) return { rscPayload }

    return { rscPayload: await new Response(renderToReadableStream(await renderRevalidated(target, page, false, true), { onError: flightOnError })).text() }
  }

  // A redirect the refreshed region reaches has to arrive as one - a region
  // refreshed because refreshOn heard its data change, on a page that now
  // redirects, showed the error page without the digest.
  const flight = renderToReadableStream(await renderRevalidated(target, page), { onError: flightOnError })

  return { rscPayload: await new Response(flight).text() }
}

/** A shared render that could not be shared - see handleRscRevalidate. */
const NOT_SHARED = Symbol('rsc-kit.not-shared')

/** Shared sections whose render read the visitor: rendered per tab from then on. */
const notShared = new Set<string>()

/** Whether target names a section of this page declared shared. */
function sharedSection(target: string, page: PageContext): boolean {
  const owner = manifest().routes.find((route: any) => route.component === page.component)
  const declared: string[] = owner?.sections ?? page.sections ?? []
  const path = declared.find((name: string) => name.split('/').pop() === target + '.section')

  return path ? isSharedSection(components[path]) : false
}

export async function handleRscPayload(
  component: string,
  props: Record<string, unknown> = {},
  layouts: LayoutEntry[] = [],
  loadings: string[] = [],
  parallelSlots: Record<string, string> = {},
  from = 0,
  pageKey = '',
): Promise<{ rscPayload: string }> {
  await instrumented()
  applyHost()

  const flight = renderToReadableStream(
    await renderTree(component, props, layouts, loadings, parallelSlots, {}, from, pageKey),
    { onError: flightOnError },
  )

  return { rscPayload: await new Response(flight).text() }
}

// PPR shell + classification (worker: rsc-ppr-shell — build-time).
//
// rpc() is replaced by a probe that records the call and never resolves, so
// every subtree depending on per-request data stays suspended while everything
// static renders normally. Whatever React has flushed when the deadline passes
// IS the shell: layouts, static markup, and Suspense fallbacks.
//
// The two flags this returns are what the prerender pipeline classifies on:
//   usedDynamicApis — the page touched rpc(), so it cannot be frozen whole
//   timedOut        — the render never finished, i.e. it is still waiting on
//                     data, so only the shell is safe to cache
// A page that sets neither is genuinely static and can be prerendered fully.
const PPR_SHELL_TIMEOUT_MS = Number(process.env.RSC_PPR_TIMEOUT_MS || 2000)
// How long a render goes without a Flight row before it counts as waiting.
const PPR_QUIET_MS = 50

export async function handleRscPprShell(
  component: string,
  props: Record<string, unknown> = {},
  layouts: LayoutEntry[] = [],
  loadings: string[] = [],
  parallelSlots: Record<string, string> = {},
  // The url this shell will be served for, when it is served for exactly one.
  // Empty for a parameterised route, whose shell is shared across every url it
  // matches and therefore cannot carry one.
  pageKey = '',
  // How long to let the render run before taking whatever has flushed.
  //
  // A parameter because not every caller is asking the same question. Deciding
  // what a page's shell IS needs the full budget — the point is to wait out
  // everything that can resolve. Asking whether anything paints at all without
  // a root fallback is a boolean about the first flush, and a page that paints,
  // paints immediately: giving that the same budget spends two seconds per
  // route to learn nothing the first millisecond did not say.
  budgetMs = PPR_SHELL_TIMEOUT_MS,
  // Whether this build can answer host calls.
  //
  // False at build: the call is answered by the backend's build process, where
  // there is one, and suspends where there is not. connection() is how a page
  // whose answer should not be stored opts out of the first.
  //
  // Asked of the caller rather than read from whatever host happens to be
  // installed, because those are different statements: a test that installed
  // one is not a build that can reach the host.
  canReachHost = false,
  // Told once, when the render has stopped producing rows and is only
  // waiting. The budget still runs - a slow query can still land and be
  // stored - but the caller no longer has to hold a slot for a render that
  // is doing nothing but watching a clock.
  onQuiet?: () => void,
): Promise<{ shellHtml: string; clientChunks: unknown; timedOut: boolean; usedDynamicApis: boolean; dynamicBecause: string[]; error?: string }> {
  // Deliberately no middleware here. The probe is asking whether the content is
  // the same for everyone, which is a question about the page. Whether a
  // particular caller may see it is a question about the request, and there is
  // no request at build time — running a guard here would refuse every time
  // and make every guarded route dynamic for the wrong reason.
  let usedDynamicApis = false

  await instrumented()
  applyHost()

  const hostCalls: string[] = []

  const needsVisitor = (said: string): Promise<unknown> => {
    usedDynamicApis = true

    // Named, as the whole-page render names them: without it a page waiting
    // on rpc() was reported as one whose data was merely slow.
    if (!hostCalls.includes(said)) hostCalls.push(said)

    // Never resolves: the awaiting component suspends and React renders its
    // Suspense fallback into the shell instead of the real content.
    return new Promise<unknown>(() => {})
  }

  // Asked of the backend when the build has one to ask: what is the same for
  // everyone is answered, and what read the visitor is a hole.
  const probe = (...args: unknown[]): Promise<unknown> =>
    buildAnswerer() ? answerAtBuild(args, needsVisitor) : needsVisitor(hostCallName(args))

  let shellHtml = ''
  let completed = false
  let error: string | undefined
  let postponed: unknown = null

  // The budget, declared before the error handler that consults it.
  const controller = new AbortController()
  const budget = buildBudget(budgetMs, () => controller.abort())

  // Quiet is a stretch with no Flight row: what is left is awaiting something,
  // and whether that something ever answers is what the budget decides. A
  // guess in one direction only - a render mistaken for quiet just overlaps
  // with the next, and is still given its whole budget.
  let quietTimer: ReturnType<typeof setTimeout> | undefined
  const stir = () => {
    if (!onQuiet) return
    clearTimeout(quietTimer)
    quietTimer = setTimeout(() => {
      // Waiting for the backend is not quiet: its answer is work to come.
      if (awaitingBuildAnswer()) return

      const told = onQuiet
      onQuiet = undefined
      told?.()
    }, PPR_QUIET_MS)
  }
  const stopListening = onBuildAnswer(() => {
    if (!awaitingBuildAnswer()) stir()
  })
  const watchForQuiet = (stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> => {
    if (!onQuiet) return stream

    stir()

    return stream.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, out) {
          stir()
          out.enqueue(chunk)
        },
      }),
    )
  }

  // Anything that failed while producing this shell.
  //
  // A rejection inside a Suspense boundary does NOT reach the caller: React
  // catches it, keeps the fallback, and the render goes on to finish. So the
  // probe looked like a page that had nothing left to do — no postponed state,
  // no thrown error — and the fallback was frozen as a finished static page.
  // A database the build machine cannot reach produced a permanently loading
  // page, stored, with the build reporting success.
  let renderFailure: string | undefined

  // A read the server could not answer, caught at a boundary: the query,
  // which a server never has, or the pathname, which a shell for a pattern
  // does not. Each hook throws with its own digest; the build names the hook.
  const caughtReadOf = (error: unknown): { hook: string; digest: string } | null => {
    const digest = (error as { digest?: string } | null)?.digest

    if (digest === 'rsc-kit:search-params-fallback') return { hook: 'useSearchParams()', digest }

    return null
  }

  const noteFailure = (e: unknown, info?: { componentStack?: string }): string | undefined => {
    const digest = redirectDigest(e)

    // A redirect is a classification here, not a failure.
    if (digest) return digest

    if (isNotFoundSignal(e)) recordNotFound()

    // A read the server could not answer, caught at a boundary: the fallback
    // there is what gets stored. Noted with its component so the build can
    // say so on the route's line; the digest goes into the document for the
    // browser to recognise.
    const caught = caughtReadOf(e)

    if (caught) {
      const where = /at ([A-Z_$][\\w$]*)/.exec(info?.componentStack ?? '')?.[1]
      noteCaughtRead(caught.hook + (where ? ' in ' + where : ''))
      return caught.digest
    }

    // Every probe ends by aborting, so React reports that abort. Asked of the
    // signal rather than matched against the message: a string test would be a
    // guess about wording, and would quietly stop working when React changed it.
    if (controller.signal.aborted) return undefined

    renderFailure ??= e instanceof Error ? e.message : String(e)
    console.error('[rsc-kit]', e)

    return undefined
  }

  // The budget is an abort signal rather than a race. \`prerender\` resolves when
  // it is aborted, handing back both what flushed and where it stopped, so there
  // is nothing left to cancel by hand and no window in which the render is still
  // going after the caller has moved on.

  // Everything the render does happens inside the scope, so the stand-in host
  // travels with it rather than with the process.
  const runWith = canReachHost
    ? (fn: () => Promise<void>) => fn()
    : (fn: () => Promise<void>) => probeHost.run(probe, fn)

  const produce = runWith(async () => {
    try {
      // Params settle only when this probe is for one concrete url. A route
      // that listed its urls is being rendered for one of them, so the page
      // can be frozen whole; a route that listed none is being rendered for
      // the pattern, where any value would be an invention.
      const tree = await renderTree(
        component,
        props,
        layouts,
        loadings,
        parallelSlots,
        {},
        0,
        pageKey,
        true,
        pageKey ? Promise.resolve(props) : patternParams(),
      )
      // Quiet about a redirect: during the probe it is a classification, not
      // a failure, and React would otherwise print a stack for every one.
      const flight = watchForQuiet(renderToReadableStream(tree, { onError: noteFailure }))
      const ssr = await ssrEntry()
      // The flight stream stays open across this. A Flight stream that has
      // closed tells the decoder the connection ended, so the boundary waiting
      // on it errors rather than staying pending — and an errored boundary is
      // finished, not postponed: it comes back null and there is nothing left
      // to resume from.
      const prerendered = await ssr.handleSsrPrerender(flight, {
        signal: controller.signal,
        onError: noteFailure,
      })

      postponed = prerendered.postponed

      const reader = prerendered.prelude.getReader()
      const decoder = new TextDecoder()

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        shellHtml += decoder.decode(value, { stream: true })
      }

      completed = true
    } catch (e: any) {
      error = e?.message ?? String(e)
    }
  })

  await produce
  budget.stop()
  stopListening()
  clearTimeout(quietTimer)

  // timedOut used to mean the stopwatch ran out. It now means React has
  // boundaries it could not finish — the thing the caller was always asking
  // about, and exact rather than inferred: a page that finishes inside the
  // budget says so by postponing nothing.
  return {
    shellHtml,
    clientChunks: {},
    timedOut: postponed !== null,
    usedDynamicApis,
    dynamicBecause: hostCalls,
    error,
    postponed,
    renderFailure,
  }
}

/**
 * What \`vite dev\` serves.
 *
 * @vitejs/plugin-rsc's dev server calls this module's default export for every
 * request, so implementing it is the whole of dev mode: the same handler the
 * production server builds, over the same route table, against modules Vite
 * re-evaluates on edit. Nothing is prebuilt, so there is no build to keep in
 * step and no NODE_ENV to match — this is React's development build because
 * Vite is running in development.
 *
 * Assets are deliberately absent: Vite serves its own.
 *
 * Frozen pages are absent *in development* — a frozen page is a build
 * artifact, and serving one here would hand back the last build's HTML for a
 * file just edited. Under Nitro this same file is also the production entry,
 * and reading that reason as applying to both is what left every built Nitro
 * server rendering live pages it had already frozen. The gate is the mode, not
 * the file.
 */
${backendPathConsts()}${fallbackOrigin === false ? '' : FALLBACK_CONSTS.replace('__ORIGIN__', JSON.stringify(fallbackOrigin))}${NITRO_HOST_CALLS.replace('__HOST_CALL_PATH__', JSON.stringify(hostCallOptions?.path ?? ''))}
let devHandler: ((request: Request) => Promise<Response | null>) | null = null
${devServer && devOverlay ? 'let devRenders: typeof import(' + JSON.stringify(join(packageDir, 'devRenders')) + ') | null = null\n' : ''}
export default async function handler(request: Request): Promise<Response> {
  // Bun.serve() would cut a quiet stream at 10 s; see quietAllowed.
  return quietAllowed(request, traced)
}

// The request's span, when the app registered an OpenTelemetry SDK - see
// tracing.ts. Around everything this entry answers: a page, a 404, a request
// passed on to the backend. Flushed through the platform's waitUntil where
// it has one, since a Worker is frozen once the response is over.
async function traced(request: Request): Promise<Response> {
  if (request.headers.get('x-rsc-kit-startup') !== null) return observed(request)

  // register() before the span: an SDK set up there - where a Worker can
  // first read the binding its exporter needs - would otherwise miss each
  // isolate's first request, whose span began against no provider. One that
  // failed is left to the engine, which asks again and reports it where it
  // always has; this request goes untraced.
  if (!(await instrumented().then(() => true, () => false))) return observed(request)

  const host = request as Request & { waitUntil?: (p: Promise<unknown>) => void; context?: { waitUntil?: (p: Promise<unknown>) => void } }
  const waitUntil = host.context?.waitUntil ?? host.waitUntil
  const keep = typeof waitUntil === 'function' ? (work: Promise<unknown>) => waitUntil.call(host.context?.waitUntil ? host.context : host, work) : undefined

  return (await inRequestSpan(request, () => observed(request), keep))!
}

async function observed(request: Request): Promise<Response> {
  // instrumentation.ts's onRequest(), once each response is over - streamed to
  // the end, or cut off. Not for the startup probe: no visitor asked for it.
  if (__instrumentation.onRequest && request.headers.get('x-rsc-kit-startup') === null) {
    return observeServed(request, served, __instrumentation.onRequest as never, __instrumentation.onRequestHeaders)
  }

  return served(request)
}

async function served(request: Request): Promise<Response> {
  try {
${devOverlayServed()}    return await serve(request)
  } catch (error) {
    // Vite re-optimised a server pre-bundle under this render. The condition
    // is over already; the page is asked to load again.
    if (import.meta.env.DEV && isOutdatedOptimizedDep(error)) return outdatedDepResponse(request)

    // A failed action, in development: its error and the backend's frames,
    // for the browser's overlay. Left to the server's generic 500 the page
    // said nothing, and the cause was in the terminal. Still printed there.
    if (import.meta.env.DEV && isActionCall(request)) {
      console.error(error)

      return devActionErrorResponse(error)
    }

    throw error
  }
}

async function serve(request: Request): Promise<Response> {
  // The startup plugin's probe. Nitro loads this module at the first request
  // rather than when the server starts, so a plugin that runs at startup
  // sends one request to load it; the module's evaluation began register(),
  // and this waits for it so a failure is reported as the startup failure it
  // is. No page is rendered and nothing is disclosed.
  if (request.headers.get('x-rsc-kit-startup') !== null) {
    await instrumented()

    return new Response(null, { status: 204 })
  }

  installHostCallsOnce()

  devHandler ??= createRscHandler({
    engine: {
      manifest,
      getStaticParams,
      installHostFn,
      checkBackend,
      handleRsc,
      handleRscStream,
      handleRscHtmlStream,
      handleRscFormPost,
      handleRscRevalidate,
      handleRscPayload,
      handleRscPprShell,
      handleRscResume,
      handleAction,
      handleQuery,
      handleApiRoute,
      resolveMetadata,
      runRouteMiddleware,
      buildId,
      criticalAssets,
    } as never,
${NITRO_HANDLER_OPTIONS}${NITRO_PRERENDERED}    maxActionBody: ${maxActionBody === undefined ? 'undefined' : String(maxActionBody)},
    trustedOrigins: ${JSON.stringify(trustedOrigins ?? [])},
    onUnroutedHost: import.meta.env.DEV ? sayUnroutedHost : undefined,
  })

${fallbackOrigin === false ? NO_FALLBACK_BODY : FALLBACK_BODY}}

/**
 * The page for a url nothing answers.
 *
 * Rendered through its layout chain like any other page, so the 404 a visitor
 * sees is the app rather than a bare string — and returned with a 404, because
 * a page that says "not found" under a 200 is a page search engines index.
 *
 * Without a not-found.tsx this is the string it always was.
 */
async function notFound(request: Request): Promise<Response> {
  // In the request's own scope. The host opens one around everything it
  // answers, and this is what is left once it has declined the url - so the
  // scope it had has closed. not-found.tsx, and the layouts it renders in,
  // read the request like any page: a cart badge, who is signed in. Outside
  // a scope that was "No request in scope", and the visitor got the bare
  // string below instead of the app.
  //
  // Only for a request that can show a page. A url no route owns, asked for
  // by an <img>, a <script>, a stylesheet - a browser's /favicon.ico, which
  // Lighthouse asks for on every run - cannot display not-found.tsx, and
  // rendering it ran every layout above it, cookie reads and queries
  // included, for an image request. Those get a plain 404 at once.
  if (!pageSaidNotFound(request) && !wantsPage(request)) {
    return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  // As the app saw it: the payload key is for caches, never for a page's search params.
  const seen = withoutPayloadKey(request)
  // A page that exports revalidate said notFound(): its 404 is judged the
  // same way, with what the page read before it said so.
  const caching = cachingOf(seen)

  return await withRequest(seen, async () => {
    // Rendered for this request: a nonce, as every page that streams gets.
    if (!caching || caching.refused) {
      const nonce = NOT_FOUND_POLICY ? newNonce() : undefined

      return await withNotFoundPolicy(await renderNotFound(seen, nonce), nonce)
    }

    renderAsNobody()

    // Kept: hashed from the body that is kept, as the host does for a page.
    return await withNotFoundPolicy(await finishCacheable(seen, await renderNotFound(seen), caching, () => true))
  })
}

/** rscKit({ contentSecurityPolicy }), for the 404 the host left to this entry. */
const NOT_FOUND_POLICY: any = ${JSON.stringify(devPolicy() || null)}

async function withNotFoundPolicy(response: Response, nonce?: string): Promise<Response> {
  if (!NOT_FOUND_POLICY || !(response.headers.get('Content-Type') ?? '').startsWith('text/html')) return response

  const kept = keptBodyOf(response)
  const hashes = nonce ? null : await inlineHashes(kept ? new TextDecoder().decode(kept) : await response.clone().text())

  response.headers.set(policyHeaderName(NOT_FOUND_POLICY), policyValue(NOT_FOUND_POLICY, { hashes, nonce }))

  return response
}

/**
 * Whether the request can display a page: a navigation, an iframe, the
 * router's own payload request, or - from a client that does not say where
 * the answer goes - one that accepts HTML. Decided by what the request says
 * it wants, never by the url's extension: a route serving /sitemap.xml never
 * reaches this.
 */
function wantsPage(request: Request): boolean {
  if (request.headers.get('X-RSC')) return true

  const dest = request.headers.get('Sec-Fetch-Dest')

  if (dest) return dest === 'document' || dest === 'iframe' || dest === 'frame'

  return (request.headers.get('Accept') ?? '').includes('text/html')
}

/**
 * The not-found.tsx that answers: the nearest above the route that said
 * notFound(), else - for a url no route owns - the one at the root, else none.
 */
function nearestNotFound(request: Request): string | null {
  const route = notFoundRouteOf(request)
  const chain = route === undefined ? [] : notFoundChain(route)

  return chain[chain.length - 1] ?? ${JSON.stringify(rootNotFound)}
}

const NOT_FOUND_LAYOUTS: Record<string, string[]> = ${JSON.stringify(notFoundLayouts)}

async function renderNotFound(request: Request, nonce?: string): Promise<Response> {
  const target = nearestNotFound(request)
  ${
    notFoundFiles.length
      ? `
  // A navigation, not a document: answer with the not-found tree as a
  // payload, at the depth the client already holds, so the router renders
  // it in place - the layout stays, the url changes, nothing reloads. The
  // status is still 404; a payload is a payload whatever it says.
  if (target && request.headers.get('X-RSC')) {
    try {
      const layouts = NOT_FOUND_LAYOUTS[target] ?? []
      const chain = layouts
      const from = sharedDepth(request.headers.get('X-RSC-Segments'), chain)
      const { rscPayload } = await handleRscPayload(
        target,
        {},
        layouts.map((component) => ({ component, props: {} })),
        [],
        {},
        from,
        new URL(request.url).pathname,
      )

      return new Response(rscPayload, {
        status: 404,
        headers: {
          'Content-Type': 'text/x-component; charset=utf-8',
          'X-RSC-Segment-Depth': String(from),
          'X-RSC-Layouts': chain.join(','),
          'Cache-Control': 'no-store',
          Vary: 'X-RSC',
        },
      })
    } catch {
      // Fall through to the document answer below.
    }
  }

  try {
    if (!target) throw new Error('no not-found.tsx')

    const layouts = NOT_FOUND_LAYOUTS[target] ?? []
    const { htmlStream, rscPayload } = await handleRscHtmlStream(
      target,
      {},
      layouts.map((component) => ({ component, props: {} })),
      [],
      {},
      {},
      nonce,
      new URL(request.url).pathname,
    )

    // The document says its payload streams in with it, as a page's does,
    // and the runtime reads it from there. Left out, the runtime decoded an
    // empty stream: "Connection closed." in development, React's #412 in a
    // build, on every 404 - over a page that looked right.
    const body = rscPayload ? inlineFlight(htmlStream, rscPayload, inlineFlightStart(layouts.join(','))) : htmlStream

    return new Response(body, {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })
  } catch {
    // A 404 page that throws is still a 404. Falling back rather than
    // answering 500 keeps the status honest about what happened.
  }
  `
      : ''
  }
  return new Response('Not found', { status: 404 })
}
${
  // After everything the entry is for: running a command reads its
  // register() and shutdown(). Only a build for an app that has commands; what
  // is in the table is decided later, when the bundle is built.
  withCommands ? commandsEntry(join(packageDir, 'commands')) : ''
}`
}

function generateEntrySsr(): string {
  const request = join(packageDir, 'request')
  const fallbackReport = join(packageDir, 'js/fallbackReport')
  const redirectDigestModule = join(packageDir, 'redirectDigest')
  const notFoundModule = join(packageDir, 'notFound')
  const earlyClicks = join(packageDir, 'js/earlyClicks')
  const inlineFlightModule = join(packageDir, 'inlineFlight')
  const installCapture = join(packageDir, 'js/installCapture')

  return `// GENERATED by rscKit() — do not edit.
import { createFromReadableStream } from '@vitejs/plugin-rsc/ssr'
import { renderToReadableStream, resume } from 'react-dom/server.edge'
import { prerender } from 'react-dom/static.edge'
import { noteFallback } from ${JSON.stringify(request)}
import { cancelledByConsumer, caughtByLoading } from ${JSON.stringify(fallbackReport)}
import { parseRedirectDigest } from ${JSON.stringify(redirectDigestModule)}
import { isNotFoundDigest } from ${JSON.stringify(notFoundModule)}
import { EARLY_CLICKS } from ${JSON.stringify(earlyClicks)}
import { READ_BLOCKS } from ${JSON.stringify(inlineFlightModule)}
import { searchSnapshotContext } from ${JSON.stringify(join(packageDir, 'js/useSearchParams'))}
import { nonceContext } from ${JSON.stringify(join(packageDir, 'js/useNonce'))}
import { createElement as h } from 'react'
${webManifestOptions ? `import { INSTALL_CAPTURE } from ${JSON.stringify(installCapture)}` : ''}

// What runs ahead of the runtime: held taps, the reader that hands the
// document's payload blocks to it (see inlineFlight.ts), and - in an app that
// can be installed at all - the browser's offer to install it. See
// installCapture.ts. The same bytes on every page of a build, which is what
// lets one hash in a Content-Security-Policy allow it.
const EARLY = EARLY_CLICKS + READ_BLOCKS${webManifestOptions ? ' + INSTALL_CAPTURE' : ''}

// Dev under a Content-Security-Policy: Vite's client gives the styles it
// injects - CSS updates, the error overlay - the nonce of a
// <meta property="csp-nonce">, as laravel-vite-plugin's @vite writes it. The
// boot script writes that tag from its own nonce, before the client loads.
const DEV_NONCE_META = ${JSON.stringify(devServer && contentSecurityPolicy ? "(function(s){if(!s||!s.nonce)return;var m=document.createElement('meta');m.setAttribute('property','csp-nonce');m.nonce=s.nonce;document.head.appendChild(m)})(document.currentScript);" : '')}

/**
 * The payload, decoded by the render it is the tree of.
 *
 * Not awaited before rendering, as it once was: a client component's chunk is
 * loaded the first time a payload names it, and @vitejs/plugin-rsc asks for
 * its modulepreload as it loads - through React DOM, which files the hint
 * under the render the call is made inside. Decoded ahead of the render, the
 * first page after a start was inside none, and named 3 of its 12 chunks; so
 * did the first page a build stored. Decoded here, the decoding runs within
 * the render, as the plugin's own starter does it.
 *
 * One component for the first render, the prerender and the resume: a shell
 * and its holes must be the same tree.
 *
 * It returns the promise rather than calling use() on it - React renders a
 * promise as what it resolves to. A hook here would be this module's React,
 * and in dev, on a start with an empty dependency cache, that is not the copy
 * React DOM renders with: every page answered 500 with "Invalid hook call"
 * until the server was restarted on a warm cache.
 */
function Decoded({ from }: { from: { stream: ReadableStream; decoded?: Promise<unknown> } }) {
  return (from.decoded ??= createFromReadableStream(from.stream)) as any
}

function decodedBy(stream: ReadableStream): unknown {
  return h(Decoded, { from: { stream } })
}

/**
 * The tree with the query it is rendered for: the request's, so a client
 * component reading useSearchParams renders on the server like any other -
 * or null where the HTML may be stored, so it refuses and the browser
 * renders it. Always wrapped, null or not: a shell prerendered at build and
 * its holes resumed per request must be the same tree, or React cannot line
 * them up.
 */
function withSearch(root: unknown, search: string | null | undefined, nonce?: string): unknown {
  // And the response's nonce, for useNonce(): undefined where the HTML may
  // be stored, which is allowed by hash instead. Always wrapped, for the
  // same reason.
  return h(
    searchSnapshotContext().Provider,
    { value: search ?? null },
    h(nonceContext().Provider, { value: nonce }, root as any),
  )
}

export async function handleSsr(
  rscStream: ReadableStream,
  nonce?: string,
  onError?: (error: unknown) => void,
  bootstrap = true,
  formState?: unknown,
  search?: string | null,
  // A crawler's request: answered once everything has rendered - see
  // crawler.ts - so the host reads the page's final word on its status.
  whole = false,
  // The host streams the payload into this document - see inlineFlight.ts.
  // Declared here so the runtime knows before its first chunk arrives.
  inline = false,
): Promise<ReadableStream> {
  const root = withSearch(decodedBy(rscStream), search, nonce)

  // Without the bootstrap the page ships no client runtime at all: no React,
  // no Flight client, no router. HTML only. A page with nothing interactive on
  // it has no use for 70kB of hydration.
  // The click listener first, then the runtime's import: a tap in the
  // seconds before the runtime hydrates is held for it rather than given
  // to the browser as a document load. See earlyClicks.ts.
  const bootstrapScriptContent = bootstrap
    ? DEV_NONCE_META + (inline ? 'self.__rsc_f=self.__rsc_f||[];' : '') +
      EARLY + (await (import.meta as any).viteRsc.loadBootstrapScriptContent('index'))
    : undefined

  // Without an onError handler React rejects each abortable task on its own,
  // and those rejections surface as unhandled — noisy for the PPR shell render,
  // which aborts on purpose once it has the shell.
  const html = await renderToReadableStream(root as any, {
    bootstrapScriptContent,
    // Scripts and the styles React hoists (a <style precedence>) alike: a
    // policy with a nonce in style-src refuses a style without one.
    nonce: nonce ? { script: nonce, style: nonce } : undefined,
    onError: onError ?? reportRenderError('ssr'),
    // What a posted form's action returned, for the useActionState that
    // asked: React seats it in the form it belongs to.
    ...(formState !== undefined ? { formState: formState as any } : {}),
    // Waiting for allReady is not enough to be whole: React still sends a
    // boundary over its chunk size (12,800 bytes) as its fallback, with the
    // content beside it and a script to swap them. A crawler that runs no
    // script read the fallback.
    ...(whole ? { progressiveChunkSize: Infinity } : {}),
  })

  if (whole) await html.allReady

  return html
}

/**
 * The same render, stopped at the first thing it cannot finish.
 *
 * \`renderToReadableStream\` and then cancelling gives you the bytes that
 * flushed and nothing else — the render is *aborted*, so React has no record of
 * where it got to. \`prerender\` aborts the same way but hands back
 * \`postponed\`: enough state to pick the render back up later, against data
 * that did not exist at build time.
 *
 * The rscStream must still be OPEN when this returns. A Flight stream that has
 * closed tells the decoder the connection ended, so the boundary waiting on it
 * *errors* rather than staying pending — and an errored boundary is not
 * postponed, it is finished. \`postponed\` comes back null and there is nothing
 * to resume.
 */
export async function handleSsrPrerender(
  rscStream: ReadableStream,
  options: { nonce?: string; bootstrap?: boolean; signal?: AbortSignal } = {},
): Promise<{ prelude: ReadableStream; postponed: unknown }> {
  // Null: a prerender is stored.
  const root = withSearch(decodedBy(rscStream), null)

  const bootstrapScriptContent =
    options.bootstrap === false
      ? undefined
      : EARLY + (await (import.meta as any).viteRsc.loadBootstrapScriptContent('index'))

  const { prelude, postponed } = await prerender(root as any, {
    bootstrapScriptContent,
    nonce: options.nonce,
    signal: options.signal,
    // Aborting is how this ends, so React's report of it is not news. A read
    // caught at a boundary is: the build attaches it to the route.
    onError: (error: unknown, info?: { componentStack?: string }) => {
      const caught = caughtReadOf(error)
      if (!caught) return
      const where = /at ([A-Z_$][\\w$]*)/.exec(info?.componentStack ?? '')?.[1]
      noteFallback(caught.hook + (where ? ' in ' + where : ''))
      return caught.digest
    },
  })

  return {
    prelude,
    postponed: postponed ?? null,
  }
}

/**
 * What a server render says about an error, first render and resume alike.
 *
 * The query-string fallback is the designed path for a stored page, and its
 * digest is what lets the client tell it from a fault on hydration; returned
 * so React writes it into the document. Under a boundary the developer wrote
 * there is nothing to say; with nothing closer than a loading.tsx, one line.
 */
/**
 * A read the server could not answer, caught at a boundary: the query, which
 * a server never has, or the pathname, which a shell for a pattern does not.
 * Each hook throws with its own digest; the build names the hook.
 */
function caughtReadOf(error: unknown): { hook: string; digest: string } | null {
  const digest = (error as { digest?: string } | null)?.digest

  if (digest === 'rsc-kit:search-params-fallback') return { hook: 'useSearchParams()', digest }

  return null
}

function reportRenderError(phase: 'ssr' | 'resume') {
  return (error: unknown, info?: { componentStack?: string }) => {
    // The consumer cancelled - a browser that left mid-stream, a prefetch
    // abandoned. React reports it as an error; the page had none.
    if (cancelledByConsumer(error)) return

    const digest = (error as { digest?: string } | null)?.digest

    // A redirect or a notFound() the render asked for arrives here as the
    // Flight row's error, once per boundary it was thrown in. The rsc side
    // already turned it into a digest on purpose; it is the page's answer,
    // and the host reads it off the digest. Not an error to print, four
    // times or once.
    if (parseRedirectDigest(digest) || isNotFoundDigest(digest)) return digest

    const caught = caughtReadOf(error)

    if (caught) {
      // The component is the first frame of React's stack. Noted on the
      // request so the build attaches it to the route; printed as one line,
      // not a stack, so the server says which boundary it wants.
      const where = /at ([A-Z_$][\\w$]*)/.exec(info?.componentStack ?? '')?.[1]

      noteFallback(caught.hook + (where ? ' in ' + where : ''))

      if (caughtByLoading(info?.componentStack)) {
        console.error(
          '[rsc-kit] ' + (where ? where + ': ' : '') +
          caught.hook + ' was read on the server with nothing closer than a loading.tsx, so the whole ' +
          'segment shows that fallback until the value arrives. A <Suspense> around the component that reads ' +
          'keeps the rest of the page painted.',
        )
      }

      return digest
    }

    console.error('[rsc-kit:' + phase + ']', error)
  }
}

/**
 * Pick a build-time render back up, against data that exists now.
 *
 * Emits ONLY what the shell left unfinished — the hidden segments plus React's
 * own script to move them into place. It is meant to be concatenated after the
 * shell, and it carries no bootstrap of its own: the shell already shipped one.
 *
 * The swap is done by that inline script, not by hydration, so the holes land
 * even on a page whose JavaScript never loads.
 */
export async function handleSsrResume(
  rscStream: ReadableStream,
  postponed: unknown,
  nonce?: string,
  // Told when React refuses to replay: the tree it recorded and the tree
  // rendering now put different components in a slot, so every hole below
  // is client-rendered instead of filled here. The caller decides what to
  // do about it; see the host.
  onReplayMismatch?: () => void,
  search?: string | null,
): Promise<ReadableStream> {
  // The same tree the shell was prerendered with, now holding this
  // request's query: the holes are filled per request.
  const root = withSearch(decodedBy(rscStream), search, nonce)

  const html = await resume(root as any, postponed as any, {
    nonce: nonce ? { script: nonce, style: nonce } : undefined,
    // The same reading of an error the first render has. This used to log
    // every error raw, so a query read the developer's own boundary caught -
    // the designed path, on every resume of a shell whose hole holds one -
    // printed as "[rsc-kit:resume] Error: useSearchParams() was read..." on
    // every request, with advice the app had already followed.
    onError: (error: unknown, info: unknown) => {
      const message = String((error as { message?: string } | null)?.message ?? error)

      if (message.includes('instead it rendered') || message.includes('resumable slots')) onReplayMismatch?.()

      return reportRenderError('resume')(error, info)
    },
  })

  return html
}
${SSR_SERVICE}`
}

/**
 * What Nitro calls this environment through.
 *
 * Nitro addresses each Vite environment as a service and calls fetch on it —
 * `mod = _mod.default || _mod; mod.fetch(req)` — so an entry that exports only
 * named functions is a 500 on every request. The named ones stay: the rsc
 * entry still reaches them through loadModule. This only adds the door Nitro
 * knocks on, and the request goes straight back to the rsc entry, which is the
 * one that owns rendering.
 */
const SSR_SERVICE = `
type RscEntry = { default: (request: Request) => Promise<Response> }

// Imported once in a build: every request comes through here, and an
// import() of a module already loaded still cost a lookup and a promise on
// each - about a sixth of a stored page's time. Asked each time in
// development, where the module runner hands back the edited module.
let rscEntry: RscEntry | undefined

export default {
  fetch: (request: Request): Promise<Response> => {
    if (rscEntry && !import.meta.env.DEV) return rscEntry.default(request)

    return import.meta.viteRsc.loadModule<RscEntry>('rsc', 'index').then((rsc) => {
      rscEntry = rsc

      return rsc.default(request)
    })
  },
}
`

function generateEntryBrowser(): string {
  const clientBootstrap = join(packageDir, 'js/createViteRscApp')

  // Only for an exported build, and only what the client needs to work out how
  // much of a page to ask for: a file server sends no headers, so without this
  // every navigation takes the whole document and replaces the root. Inlined
  // rather than fetched, so it costs no request. Omitted entirely otherwise —
  // a server answers this, and shipping a route table to every browser for
  // nothing is a page-weight cost with no benefit.
  const routesForClient = staticPayloads
    ? routeManifest().routes.map((route) => ({
        segments: route.segments,
        layouts: route.layouts,
      }))
    : null

  // The table, and the module that can read it, in an export's entry and in
  // no other: createViteRscApp does not import the matching, so a
  // server-backed app's runtime has none. Before the app starts - the page's
  // own chain is the first thing asked of it.
  const staticRoutes = routesForClient
    ? `import { setStaticRoutes } from ${JSON.stringify(join(packageDir, 'js/staticRoutes'))}\n` +
      `setStaticRoutes(${JSON.stringify(routesForClient)})\n`
    : ''

  const refreshModule = join(packageDir, 'js/navigate')
  const chunkPreload = join(packageDir, 'js/chunkPreload')
  const devErrorOverlay = join(packageDir, 'js/devErrorOverlay')
  // Only when the backend described an action's input: otherwise no form
  // looks for one, and the entry is what it was.
  const formSchemas = Object.values(hostActions).some((exports) =>
    Object.values(exports).some((target) => hostSchemas[target]),
  )
    ? `import { setFormSchemas } from ${JSON.stringify(join(packageDir, 'js/formSchemas'))}\n` +
      `setFormSchemas(() => import(${JSON.stringify(FORM_SCHEMAS_ID)}))\n`
    : ''

  return `// GENERATED by rscKit() — do not edit.
${clientInstrumentationImport(sourceDir)}import { createViteRscApp } from ${JSON.stringify(clientBootstrap)}
import { refresh } from ${JSON.stringify(refreshModule)}
import { setChunkLoader } from ${JSON.stringify(chunkPreload)}
import * as clientReferences from 'virtual:vite-rsc/client-references'
${formSchemas}${staticRoutes}
// How a client component's id becomes its chunk, for loading the ones a
// prefetched page uses before the tap - see chunkPreload.ts. The same map the
// runtime loads them through, so a chunk loaded here is the one it finds.
// A production build only: in development the runtime imports by path.
if (import.meta.env.PROD) {
  const references = (clientReferences as { default: Record<string, () => Promise<unknown>> }).default
  setChunkLoader((id) => references[id]?.())
}

// A failed server action, on the page as Vite's error overlay - development
// only, and loaded only there: removed from a production build with the
// branch it is in.
if (import.meta.env.DEV) {
  void import(${JSON.stringify(devErrorOverlay)}).then((overlay) => overlay.installDevActionErrors())
}
${
  devServer && devOverlay
    ? `
// How production will answer this page, and why: the badge in the corner.
// Written only into the entry vite dev serves - rscKit({ devOverlay: false })
// leaves it out there too - so a build has none of it.
if (import.meta.env.DEV) {
  void import(${JSON.stringify(join(packageDir, 'js/devRenderOverlay'))}).then((badge) => badge.installDevRenderOverlay())
}
`
    : ''
}
createViteRscApp(document, ${JSON.stringify(interceptManifest())}, ${JSON.stringify({
    staticPayloads: staticPayloads || null,
    // Every route.ts, as a url pattern, so a link to one is treated as an
    // anchor rather than prefetched and fetched as a page - and so is
    // anything under a prefix the app named as the backend's.
    apiRoutes: [
      ...(routeManifest().apis ?? []).map((api) => patternOf(api.segments)),
      ...backendPatterns(backendPaths),
    ],
  })})

// A server component is not a module the browser has, so Vite cannot replace
// it the way it replaces a client one. @vitejs/plugin-rsc says so instead:
// when a module in the rsc graph changes it sends this, and re-fetching the
// payload is the update. Without a listener an edit to a page reaches the
// server and stops there, and the browser goes on showing the old render
// until someone reloads by hand.
//
// 'all', not 'page': a layout is a server component too, and refreshing only
// below it would leave an edited layout on screen unchanged. It costs nothing
// extra — a client component below is remounted either way, because the new
// payload carries a fresh reference to its module. Editing that component
// directly is the case where state survives, and that is Fast Refresh doing
// it rather than this.
if (import.meta.hot) {
  import.meta.hot.on('rsc:update', () => {
    void refresh('all')
  })
}
${
  offline
    ? `
// Registered after load rather than during it, so fetching and installing the
// worker competes with nothing the first visit actually needs. The second
// visit is the one it is for.
//
// Not in development: the dev server is the thing you are editing, and a
// worker answering from a cache in front of it turns every edit into a
// question about which copy you are looking at.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const register = () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // A worker that will not register is not a reason for the page to fail.
      // The app works; it just will not survive being reloaded offline.
    })
  }

  // This runs after the boot payload has been fetched and decoded, and on a
  // fast load the page has finished loading by then - a listener added now
  // waits for an event that has already fired, and nothing registered until
  // the next navigation.
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register)
}
`
    : ''
}`
}

/**
 * Intercepted URL patterns, published by the host before the build.
 *
 * The client has to recognise an intercepted link before it asks the server,
 * so the patterns are baked into the browser entry. The host owns the file
 * because it owns route discovery; an absent or unreadable one just means no
 * interception, never a failed build.
 */
/**
 * The intercepted urls the client router has to recognise, in its dialect.
 *
 * Generated here rather than read from a file the host wrote. The host used to
 * discover these because it owned the walk of app/; now the plugin does, and a
 * host writing them meant producing this file before the build that needed it —
 * an ordering that only worked because the two steps happened to be in the
 * right sequence.
 */
export function interceptManifest(
  intercepts: { segments: RouteSegment[]; slot: string }[] = routeManifest().intercepts,
): Array<{ pattern: string; slot: string }> {
  // Most specific first, as the server ranks them, since the client takes the
  // first that matches: in manifest order, /(.)posts/[slug] could open where
  // /(.)posts/new is the interceptor the server answers with.
  const ranked = [...intercepts].sort((a, b) => specificity(b.segments).localeCompare(specificity(a.segments)))

  return ranked.map((entry) => ({
    // A regular expression's source, written here where a segment's kind is
    // known. The client used to build one from the directory names, and
    // could not: a catch-all reached it as [path] and matched one segment,
    // [post-id] became a character class that threw on every navigation, and
    // the dot in a directory name matched any character.
    pattern:
      '^' +
      entry.segments
        .map((seg) =>
          seg.type === 'static'
            ? '/' + seg.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            : seg.type === 'catchAll'
              ? '(?:/.*)?'
              : seg.type === 'host'
                ? ''
                : '/[^/]+',
        )
        .join('') +
      '/?$',
    slot: entry.slot,
  }))
}

// ── Validation ───────────────────────────────────────────────────────────────

/**
 * Extract the body of a file's default-exported function.
 *
 * Only the page component's OWN body matters for the loading.tsx rule — sibling
 * components declared in the same file render behind their own boundaries, so
 * their host calls do not block the route's shell.
 */
function defaultExportBody(source: string): string | null {
  const match = source.match(/export\s+default\s+(?:async\s+)?function[^(]*\([^)]*\)\s*{/)
  if (!match) return null

  // Walk from the opening brace to its match, ignoring braces in strings.
  let depth = 0
  const start = match.index! + match[0].length - 1

  for (let i = start; i < source.length; i++) {
    const ch = source[i]
    if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) return source.slice(start, i + 1)
  }

  return null
}

/**
 * Does the page component's own render block on the host callable?
 *
 * Only an awaited call blocks. Starting a call and handing the promise to a
 * child — for a client component to unwrap with use() inside its own Suspense
 * boundary — lets the page paint immediately and needs no loading.tsx.
 *
 * The check is deliberately syntactic: a call awaited indirectly, through a
 * variable, is not caught. That errs toward letting a build through rather than
 * rejecting a page that is actually fine.
 */
function pageBlocksOnHostCall(source: string): boolean {
  const isAsyncDefault = /export\s+default\s+async\s+function/.test(source)
  if (!isAsyncDefault) return false

  const body = defaultExportBody(source)

  // Matches `await rpc(`, and the explicitly-qualified forms a typed codebase
  // may use: `await globalThis.rpc(` / `await (globalThis as any).rpc(`.
  const qualifier = '(?:\\(\\s*globalThis[^)]*\\)\\s*\\.\\s*|globalThis\\s*\\.\\s*)?'
  const awaited = new RegExp(`\\bawait\\s+${qualifier}${hostGlobal}\\s*[<(]`)

  return body !== null && awaited.test(body)
}

/** Walk up from the page directory to app/ looking for a loading file. */
function hasLoadingInChain(pageDir: string): boolean {
  let dir = pageDir

  while (dir.startsWith(appDir)) {
    if (findRouteFile(dir, 'loading')) return true
    if (dir === appDir) break
    dir = dirname(dir)
  }

  return false
}

/**
 * A route needs loading.tsx only when the PAGE ITSELF blocks — an async default
 * export awaiting the host callable, or the host resolving props dynamically. Both
 * suspend before anything can paint, so without a boundary the user sees a
 * blank screen. A page whose slow work lives in children behind their own
 * <Suspense> already paints a shell and needs nothing.
 */
/**
 * An `error.tsx` has to be a client component.
 *
 * It is rendered inside a React error boundary, which is a class component in
 * the browser, and it is handed a `reset` callback to call. A server component
 * can be neither. Caught here rather than at runtime, where the symptom is a
 * boundary that renders nothing while the error it was written for goes to the
 * console.
 */
function validateErrorBoundaries(): string[] {
  const wrong: string[] = []

  for (const c of components.values()) {
    if (!c.name.endsWith('/error')) continue

    const source = readFileSync(c.absPath, 'utf-8')

    if (!/^\s*['"]use client['"]/m.test(source)) {
      wrong.push(`  ${relative(projectRoot, c.absPath)}`)
    }
  }

  return wrong
}

function validateLoadingBoundaries(): string[] {
  const errors: string[] = []

  for (const c of components.values()) {
    if (!c.name.endsWith('/page') && c.name !== 'app/page') continue

    const pageDir = dirname(c.absPath)
    const source = readFileSync(c.absPath, 'utf-8')

    let reason: string | null = null

    // Only a guess, and wrong where the build asks the backend: the page waits
    // for an answer that is stored with it. One that needs a visitor is refused
    // by its own render, which names the call.
    if (!hostCallsCommand && pageBlocksOnHostCall(source)) {
      reason = `its default export awaits ${hostGlobal}()`
    }

    if (reason && !hasLoadingInChain(pageDir)) {
      errors.push(`  ${c.name} — ${reason}, but has no loading.tsx in its directory chain`)
    }
  }

  return errors
}

// ── Plugin ───────────────────────────────────────────────────────────────────

/** Names of plugins that transform JSX and must run after rsc() has split it. */
const JSX_PLUGIN_PATTERN = /react|babel|oxc/i

/**
 * The server-side stand-in for a client export, made extendable.
 *
 * In the rsc environment plugin-rsc replaces every export of a "use client"
 * module with a stub that throws when called. It emits the stub as an arrow
 * function, and an arrow function has no prototype, so a server module that
 * does `class NullStore extends ReactStore` - base-ui does, with only the
 * base class marked "use client" - dies at the class declaration with
 * "The superclass is not a constructor", on a line nobody wrote, whenever a
 * server component imports the library directly. Next.js allows that import;
 * React's own client references are proxies over a real function.
 *
 * A `function` stub has a prototype, so the declaration succeeds, and the
 * stub still throws - now from `super()`, with its own message - if the
 * class is ever constructed on the server.
 */
const CLIENT_STUB = /registerClientReference\(\s*\(\) => \{ throw new Error\("Unexpectedly client reference export '"/g

/**
 * The server's render of client components, with names a second bundler
 * cannot change. See stableNames.ts: a replay matches slots by component
 * name, and `bun build --compile` renames whatever collides when it merges
 * module scopes. Stamped on the ssr output as written, so the names are
 * the ones the prerender recorded - it renders from this same output - and
 * the ones anything serving it reads, compiled or not.
 */
function stableComponentNames(): Plugin {
  return {
    name: 'rsc-kit:stable-component-names',
    apply: 'build',
    applyToEnvironment: (environment) => environment.name === 'ssr',
    renderChunk(code) {
      const stamped = stampDisplayNames(code, (source) => parseAst(source) as never)

      return stamped === code ? null : { code: stamped, map: null }
    },
  }
}

function extendableClientReferences(): Plugin {
  return {
    name: 'rsc-kit:extendable-client-references',
    enforce: 'post',
    applyToEnvironment: (environment) => environment.name === 'rsc',
    transform(code) {
      if (!code.includes('Unexpectedly client reference export')) return

      return {
        code: code.replace(
          CLIENT_STUB,
          'registerClientReference(function () { throw new Error("Unexpectedly client reference export \'"',
        ),
        map: null,
      }
    },
  }
}

/**
 * The worker the dev server serves at /sw.js: it removes the one a production
 * run left on this origin, and the caches with it, then reloads each page it
 * was controlling so they load uncontrolled. Nothing else runs in development.
 */
export const DEV_WORKER = `self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter((k) => k.startsWith('rsc-kit-')).map((k) => caches.delete(k)))
    await self.clients.claim()
    const pages = await self.clients.matchAll({ type: 'window' })
    await self.registration.unregister()
    for (const page of pages) page.navigate(page.url).catch(() => {})
  })())
})
`

/**
 * A build without `offline` writes the same worker at /sw.js. An app that had
 * `offline` on and turned it off left a worker in every browser that had
 * visited: the browser keeps asking for /sw.js, a 404 there replaces nothing,
 * and the old worker went on answering from its cache with nothing left to
 * tell it a new build existed. A browser that never had a worker never asks
 * for the file. An app's own public/sw.js is its own and is left alone.
 */
export function retireServiceWorker(clientDir: string): boolean {
  const file = join(clientDir, 'sw.js')

  if (!existsSync(clientDir) || existsSync(file)) return false

  writeFileSync(file, DEV_WORKER)

  return true
}

/**
 * A read of import.meta.env.PUBLIC_*, refused by name.
 *
 * PUBLIC_ was a client prefix beside VITE_ until 0.22. Dropped silently, a
 * read of one would compile to undefined - in the browser, for a pixel id or
 * an api url, with nothing said anywhere - so the build names each file that
 * still reads one and the variable to rename, and stops. Server code reading
 * process.env.PUBLIC_* is untouched: that is an ordinary server variable.
 */
export function publicPrefixReads(code: string): string[] {
  return [...new Set([...code.matchAll(/\bimport\.meta\.env\.(PUBLIC_[A-Za-z0-9_]+)/g)].map((m) => m[1]))]
}

function publicPrefixRefused(): Plugin {
  return {
    name: 'rsc-kit:public-prefix',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('/node_modules/') || !code.includes('import.meta.env.PUBLIC_')) return

      const names = publicPrefixReads(code)

      if (names.length === 0) return

      this.error(
        `${id.split('?')[0]} reads ${names.map((n) => `import.meta.env.${n}`).join(', ')}. ` +
          'Only VITE_ variables reach the browser now; rename ' +
          names.map((n) => `${n} to VITE_${n.slice('PUBLIC_'.length)}`).join(', ') +
          ' in the code and in your .env files.',
      )
    },
  }
}

/**
 * A section whose section() name is not its file's.
 *
 * A section is found by its file: `orders.section.tsx` is the one
 * revalidate('orders') re-renders, on this page or beside its layouts. Its
 * boundary in the browser waits under the name section() was given. Two names
 * for one region, and both ways round it failed: revalidate('admin-table') on
 * a table.section.tsx typechecked - the route types read section() - and was
 * refused at the renderer, while revalidate('table') re-rendered it and the
 * browser filed the answer under a name no boundary was waiting for, so nothing
 * on screen changed and nothing said so.
 *
 * One name, then, and the file's is the one the rest already keys on. Only a
 * literal is read; a name computed at runtime is not seen here, as it is not
 * seen by the route types.
 */
export function sectionNameMismatch(file: string, code: string): string | null {
  const stem = (file.split('?')[0]!.split('/').pop() ?? '').replace(SECTION_FILE, '')
  const named = [...code.matchAll(/\bsection\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]!)
  const wrong = named.filter((name) => name !== stem)

  if (wrong.length === 0) return null

  return (
    `${file.split('?')[0]} calls section(${wrong.map((name) => JSON.stringify(name)).join(', ')}), and its file names it ${JSON.stringify(stem)}. ` +
    `A section is found by its file, so revalidate() and the boundary on screen would disagree. ` +
    `Rename the file to ${wrong[0]}.section.tsx, or pass ${JSON.stringify(stem)} to section().`
  )
}

function sectionNameRefused(): Plugin {
  return {
    name: 'rsc-kit:section-name',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('/node_modules/') || !SECTION_FILE.test(id.split('?')[0]!)) return

      const message = sectionNameMismatch(id, code)

      if (message) this.error(message)
    },
  }
}

/**
 * Named imports from a barrel package, unrolled on the server environments.
 *
 * The browser gets lucide pre-bundled; the server environments do not, so
 * `import { ArrowRight } from 'lucide-react'` loaded and transformed every
 * icon module - 3,700 transforms, twenty-five seconds before the first
 * document, for thirteen icons. See barrelImports. Development only: a
 * build tree-shakes the barrel itself.
 */
function barrelImportsPlugin(): Plugin {
  const entries = new Map<string, string | null>()

  return {
    name: 'rsc-kit:barrel-imports',
    apply: () => barrelImports && process.env.NODE_ENV !== 'production',
    enforce: 'pre',
    applyToEnvironment: (environment) => environment.name === 'rsc' || environment.name === 'ssr',
    async transform(code, id) {
      if (id.includes('/node_modules/') || !/\.[cm]?[jt]sx?$/.test(id.split('?')[0])) return
      if (!code.includes('from')) return

      const pending: Promise<void>[] = []
      const wanted = new Set<string>()

      for (const m of code.matchAll(/import\s*(?:type\s+)?\{[^}]*\}\s*from\s*['"]([^'"./][^'"]*)['"]/g)) {
        wanted.add(m[1])
      }

      for (const specifier of wanted) {
        if (entries.has(specifier)) continue

        pending.push(
          this.resolve(specifier, id).then((resolved) => {
            entries.set(specifier, resolved && !resolved.external ? resolved.id.split('?')[0] : null)
          }),
        )
      }

      await Promise.all(pending)

      const out = unrollBarrelImports(code, (specifier) => entries.get(specifier) ?? null)

      return out === null ? undefined : { code: out, map: null }
    },
  }
}

/**
 * "use ssr" modules, rewritten for the server-components environment into
 * proxies that call the real module in the ssr environment. See useSsr.ts.
 *
 * Before every other transform, so the cross-environment import this emits
 * is still ahead of plugin-rsc's handling of it - and so the module's own
 * imports, react-dom/server among them, are never resolved here at all.
 */
function ssrModulesPlugin(): Plugin {
  return {
    name: 'rsc-kit:use-ssr',
    enforce: 'pre',
    applyToEnvironment: (environment) => environment.name === 'rsc' || environment.name === 'ssr',
    transform(code, id) {
      if (!code.includes('use ssr')) return

      // In the environment the module runs in, the directive has done its
      // work and is a string the bundler warns about. Out it goes.
      if (this.environment.name === 'ssr') {
        const stripped = withoutSsrDirective(code)

        return stripped === null ? undefined : { code: stripped, map: null }
      }

      try {
        const proxy = ssrProxyModule(code, id)

        return proxy === null ? undefined : { code: proxy, map: null }
      } catch (error) {
        if (error instanceof UseSsrError) this.error(error.message)

        throw error
      }
    },
  }
}

/**
 * react-dom/server, imported where server components render, becomes a
 * module that throws the fix instead of React's refusal - naming the app
 * file that imported it (through @react-email/render, say) and the
 * directive that moves it. The build says the same once, as a warning.
 */
const RENDERER_STUB = '\0rsc-kit:react-dom-server?from='

/** What react-dom/server exports, across its node, edge and browser entries. */
const SERVER_RENDERER_EXPORTS = [
  'renderToString',
  'renderToStaticMarkup',
  'renderToReadableStream',
  'renderToPipeableStream',
  'renderToStaticNodeStream',
  'resume',
  'resumeToPipeableStream',
  'resumeAndPrerender',
  'resumeAndPrerenderToNodeStream',
  'prerender',
  'prerenderToNodeStream',
]

export function serverRendererInRsc(): Plugin {
  const warned = new Set<string>()

  const appImporter = (
    ctx: {
      environment: { mode: string; moduleGraph?: unknown }
      getModuleInfo(id: string): { importers: readonly string[] } | null
    },
    importer: string | null,
  ): string | null => {
    let current = importer

    for (let hop = 0; current && hop < 12; hop++) {
      if (!current.includes('/node_modules/')) return relative(process.cwd(), current.split('?')[0])

      const next: string | undefined =
        ctx.environment.mode === 'build'
          ? ctx.getModuleInfo(current)?.importers[0]
          : ((
              ctx.environment.moduleGraph as
                | {
                    getModuleById(id: string): { importers: Set<{ id: string | null }> } | undefined
                  }
                | undefined
            )
              ?.getModuleById(current)
              ?.importers.values()
              .next().value?.id ?? undefined)

      if (!next) break

      current = next
    }

    return importer ? relative(process.cwd(), importer.split('?')[0]) : null
  }

  // Per package, so a dependency imported from twenty files is read once.
  const externalRenderers = new Map<string, boolean>()
  // Per app file: whether it is a "use ssr" module, read once.
  const ssrModules = new Map<string, boolean>()
  const isUseSsrModule = (importer: string): boolean => {
    const file = importer.split('?')[0]
    let answer = ssrModules.get(file)

    if (answer === undefined) {
      try {
        answer = hasUseSsr(readFileSync(file, 'utf-8'))
      } catch {
        answer = false
      }

      ssrModules.set(file, answer)
    }

    return answer
  }
  // Packages already named by the warning above, so the stub's own warning
  // - "imported by node_modules/<package>/dist/index.mjs" - stays quiet for
  // them: one problem, one line.
  const warnedPackages = new Set<string>()

  return {
    name: 'rsc-kit:server-renderer',
    // Before Vite's own resolver, which otherwise answers react-dom/server
    // with React's react-server entry - a real module missing the export,
    // and a build that fails on MISSING_EXPORT with no mention of the fix.
    enforce: 'pre',
    applyToEnvironment: (environment) => environment.name === 'rsc',
    async resolveId(source, importer) {
      // Only an import from a module: a resolve with no importer is Vite
      // asking whether the specifier exists - deciding what to externalise -
      // and answering that with the stub would answer the wrong question.
      if (SERVER_RENDERER.test(source)) {
        return importer ? RENDERER_STUB + encodeURIComponent(importer) : undefined
      }

      // A bare import from app code of a package the build leaves external:
      // its own import of react-dom/server is never resolved here, so the
      // stub above never sees it. @react-email/render, imported by an
      // action, built clean and threw React's refusal at the first visitor.
      // The package is read once for the import, and the build warns the
      // same way it does for a direct one - naming the app file and the
      // package - without stubbing a module that may also be used well.
      if (!importer || importer.includes('/node_modules/') || importer.startsWith('\0')) return
      if (!/^(?:@[\w.-]+\/)?[\w.-]+/.test(source) || source.startsWith('.')) return
      // The generated entries import plugin-rsc, whose ssr half imports the
      // renderer for its own reasons; that is the build's, not the app's.
      if (outDir && importer.startsWith(outDir)) return

      const name = source.startsWith('@') ? source.split('/').slice(0, 2).join('/') : source.split('/')[0]

      if (name === 'react-dom' || name === 'react' || name.startsWith('@rsc-kit/') || name.startsWith('@vitejs/'))
        return

      // A "use ssr" module is where this warning sends the rendering. This
      // environment gets a proxy in its place, but Vite's dependency scan
      // reads the source as written and resolves its imports here anyway:
      // a port that had followed the advice was given it on every dev start.
      if (isUseSsrModule(importer)) return

      let imports = externalRenderers.get(name)

      if (imports === undefined) {
        // Vite answers a dependency either as external, by its bare name,
        // or by the file it resolved to under node_modules - which of the
        // two depends on how the environment was set up, and both are a
        // dependency whose imports the build will not look inside.
        const resolved = await this.resolve(source, importer, { skipSelf: true })
        const id = resolved?.id ?? ''
        const marker = `/node_modules/${name}/`
        const at = id.lastIndexOf(marker)
        const dir = resolved?.external
          ? installedPackageDir(name, dirname(importer.split('?')[0]))
          : at !== -1
            ? id.slice(0, at + marker.length - 1)
            : null

        imports = dir !== null && importsServerRenderer(dir)
        externalRenderers.set(name, imports)
      }

      if (!imports) return

      const message =
        `${relative(process.cwd(), importer.split('?')[0])} imports ${name}, which imports react-dom/server, and ` +
        serverRendererMessage(null).replace(/^react-dom\/server cannot run/, 'that cannot run')

      if (!warned.has(message)) {
        warned.add(message)
        warnedPackages.add(name)
        this.warn(message)
      }
    },
    load(id) {
      if (!id.startsWith(RENDERER_STUB)) return

      const importer = decodeURIComponent(id.slice(RENDERER_STUB.length)) || null
      const message = serverRendererMessage(appImporter(this as never, importer))

      // The last node_modules segment: Bun's store nests the real package
      // under node_modules/.bun/<pkg>@<v>/node_modules/<pkg>.
      const viaPackage = [...(importer ?? '').matchAll(/\/node_modules\/((?:@[^/]+\/)?[^/]+)\//g)].at(-1)?.[1]

      if (
        this.environment.mode === 'build' &&
        !warned.has(message) &&
        !(viaPackage && warnedPackages.has(viaPackage))
      ) {
        warned.add(message)
        this.warn(message)
      }

      // Every name the renderer exports, each throwing the fix when called.
      // A module that threw when loaded took the whole server down at boot
      // for one action nobody had called yet, and a stub with no exports
      // failed the build on MISSING_EXPORT with the message scrolled past.
      const refuse = `() => { throw new Error(${JSON.stringify(message)}) }`

      return (
        SERVER_RENDERER_EXPORTS.map((name) => `export const ${name} = ${refuse};`).join('\n') +
        `\nexport const version = "0.0.0";\nexport default { ${SERVER_RENDERER_EXPORTS.join(', ')}, version };\n`
      )
    },
  }
}

/**
 * The project's typecheck, as part of the build.
 *
 * Runs once, in the first environment to start, after the route types have
 * been written by the config hook - so a link to a route that does not exist
 * is an error here and not a 404 found after deploying. Skipped where the
 * project is not doing this checking at all: no tsconfig.json, or no
 * typescript to run. Its own output is the message, because that is what
 * the developer would have read from `tsc`.
 */
export type TypecheckOutcome =
  | { ran: false; because: 'no tsconfig' | 'no typescript' }
  | { ran: true; ok: true; seconds: number }
  | { ran: true; ok: false; output: string }

/**
 * `tsc --noEmit` on the project's own tsconfig, the way `check` runs it.
 *
 * Through package.json rather than a subpath: TypeScript's exports map does
 * not expose bin/tsc, and the bin field is where the name lives. Its output
 * is the message, because that is what the developer would have read.
 */
export function typecheckProject(root: string): TypecheckOutcome {
  const tsconfig = join(root, 'tsconfig.json')

  if (!existsSync(tsconfig)) return { ran: false, because: 'no tsconfig' }

  let tsc: string

  try {
    const fromApp = createRequire(join(root, 'package.json'))
    const manifest = fromApp.resolve('typescript/package.json')
    const bin = (fromApp(manifest) as { bin?: string | Record<string, string> }).bin
    const relative = typeof bin === 'string' ? bin : bin?.tsc

    if (!relative) return { ran: false, because: 'no typescript' }

    tsc = join(dirname(manifest), relative)
  } catch {
    return { ran: false, because: 'no typescript' }
  }

  const started = Date.now()
  const script = /\.[cm]?js$/.test(tsc) || !/\.\w+$/.test(tsc)
  const result = spawnSync(
    script ? process.execPath : tsc,
    // Plain lines, not coloured ones: they go into a build error, and the
    // test that reads them is a reader too.
    [...(script ? [tsc] : []), '--noEmit', '--pretty', 'false', '-p', tsconfig],
    { cwd: root, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 },
  )

  if (result.status === 0) return { ran: true, ok: true, seconds: (Date.now() - started) / 1000 }

  return {
    ran: true,
    ok: false,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim(),
  }
}

/**
 * The project's typecheck, as part of the build.
 *
 * Runs once, in the first environment to start, after the route types have
 * been written by the config hook - so a link to a route that does not exist
 * is an error here and not a 404 found after deploying. Skipped where the
 * project is not doing this checking at all: no tsconfig.json, or no
 * typescript to run.
 */
function typecheckPlugin(): Plugin {
  let ran = false

  return {
    name: 'rsc-kit:typecheck',
    apply: 'build',
    buildStart() {
      if (ran || !typecheck || isWatch) return

      ran = true

      const outcome = typecheckProject(projectRoot)

      if (!outcome.ran) return

      if (outcome.ok) {
        log(`typecheck: ok (${outcome.seconds.toFixed(1)}s)`)

        return
      }

      throw new Error(
        '[rsc-kit] The typecheck failed, so the build stops here.\n\n' +
          outcome.output +
          '\n\nrscKit({ typecheck: false }) builds without it.',
      )
    },
  }
}

/**
 * The engine's modules that exist for the server, by file under the package
 * and the entry point an app imports them through.
 *
 * Importing one from a file the browser also imports does not fail at runtime:
 * the module loads, a dynamic import of a Node builtin is left dangling, and
 * Vite prints that it was "externalized for browser compatibility". The
 * warning is the only trace of a server module having shipped to every visitor
 * - `redirect()` reached the dashboard's bundle through a helper file that a
 * client component and a page both imported. Named here so it is refused.
 *
 * Internal files that only a server entry reaches are listed against the entry,
 * so the message names what the app imported rather than what that imports.
 */
export const SERVER_ONLY: Record<string, string> = {
  request: 'request',
  redirect: 'redirect',
  revalidate: 'revalidate',
  flash: 'flash',
  draft: 'draft',
  cache: 'cache',
  'js/section': 'section',
  'js/refreshOn': 'section',
  host: 'host',
  hostCalls: 'adapter/host-calls',
  commands: 'commands',
  prerender: 'prerender',
  export: 'export',
  files: 'files',
  'build-rsc-vite': 'internal/build',
  embed: 'embed',
  typegen: 'internal/typegen',
  conformance: 'adapter/conformance',
  testing: 'testing',
  vite: 'vite',
}

/** The entry point a module of this package is reached through, when it is a server-only one. */
export function serverOnlyEntry(id: string, root: string): string | null {
  const file = relative(root, id.split('?')[0]!).replace(/\\/g, '/')

  if (file.startsWith('..') || isAbsolute(file)) return null

  const key = file.replace(/\.(c|m)?(j|t)sx?$/, '')

  return SERVER_ONLY[key] ?? null
}

/**
 * Refuse a server-only module in the browser bundle, with the files that
 * brought it there.
 *
 * Only the client environment: the ssr one renders client components to HTML on
 * the server and imports the request module legitimately, and the rsc one is
 * where these belong. In a build it is read off the finished module graph; in
 * dev, as the browser asks for each module.
 */
function serverOnlyInTheBrowser(): Plugin {
  const fail = (entry: string, chain: string[]): never => {
    const files = chain.map((file) => relative(projectRoot, file).replace(/\\/g, '/'))
    const lines = files.map((file, i) => `  ${i === 0 ? 'imported by' : 'which is imported by'} ${file}`)

    throw new Error(
      `[rsc-kit] '${PACKAGE_NAME}/${entry}' is for the server, and ended up in the browser bundle:\n` +
        lines.join('\n') +
        '\n\nA file the browser imports must not import it, even to call it only on the server. ' +
        'Move what needs it into a file that only server components import, and keep what a client ' +
        'component needs in another.',
    )
  }

  const chainOf = (start: string, importersOf: (id: string) => readonly string[]): string[] => {
    const chain: string[] = []

    for (let id: string | undefined = importersOf(start)[0]; id && chain.length < 6; id = importersOf(id)[0]) {
      if (chain.includes(id)) break
      chain.push(id.split('?')[0]!)
    }

    return chain
  }

  return {
    name: 'rsc-kit:server-only',
    applyToEnvironment: (environment) => environment.name === 'client',
    // In dev, the first request for it. The graph the browser asks for grows as
    // pages are visited, so this is where a leak shows up there.
    transform(_code, id) {
      if (this.environment.mode === 'build') return

      const entry = serverOnlyEntry(id, packageDir)

      if (!entry) return

      // Only a dev environment has a module graph; a build reads the bundler's.
      const graph = (
        this.environment as unknown as {
          moduleGraph?: { getModuleById(id: string): { importers: Set<{ id: string | null }> } | undefined }
        }
      ).moduleGraph
      const importers = (of: string) => [...(graph?.getModuleById(of)?.importers ?? [])].map((m) => m.id ?? '')

      fail(entry, chainOf(id, importers))
    },
    buildEnd() {
      if (this.environment.mode !== 'build') return

      for (const id of this.getModuleIds()) {
        const entry = serverOnlyEntry(id, packageDir)

        if (entry)
          fail(
            entry,
            chainOf(id, (of) => this.getModuleInfo(of)?.importers ?? []),
          )
      }
    },
  }
}

/**
 * Which server files import a client library, read off the rsc environment's
 * module graph once it is built. plugin-rsc classifies the client packages
 * (every package with react among its peers) and excludes them from the
 * server optimizers; that list is the one used here, minus this package -
 * a server component importing Link is the norm - and plugin-rsc's own.
 */
function clientImportsAudit(): Plugin {
  return {
    name: 'rsc-kit:client-imports',
    apply: 'build',
    applyToEnvironment: (environment) => environment.name === 'rsc',
    buildEnd() {
      const excluded = (resolvedConfig?.environments?.rsc?.optimizeDeps?.exclude as string[] | undefined) ?? []
      const clientPackages = excluded.filter((name) => !name.startsWith('@vitejs/plugin-rsc'))

      if (clientPackages.length === 0) return

      clientLibraryImports = serverImportsOfClientPackages(
        {
          moduleIds: () => this.getModuleIds(),
          importedIds: (id) => this.getModuleInfo(id)?.importedIds ?? [],
          importers: (id) => this.getModuleInfo(id)?.importers ?? [],
          code: (id) => this.getModuleInfo(id)?.code ?? null,
        },
        {
          sourceDir,
          clientPackages,
          ignore: [PACKAGE_NAME, 'server-only', 'client-only'],
        },
      )
    },
  }
}

const ACTION_ROUTES_ID = 'virtual:rsc-kit/action-routes'

/** The graphs plugin-rsc's scan builds walked, for actionRoutesPlugin. Empty until they ran. */
const scannedGraphs: { server?: Map<string, string[]>; client?: Map<string, string[]> } = {}

/**
 * What each module imports by name, per scan environment: importer to the id
 * it imports to the names it takes. Read off the source before the scan strips
 * it to bare imports; a module that did not parse has no entry, which is all
 * of its imports' names - the safe side.
 */
const scannedNames: Record<string, Map<string, Map<string, string[]>>> = {}

/**
 * Each page's files, by the key a request is matched to: the route's
 * component, and "" for a url no route owns, which renders the root's
 * not-found inside the root layouts. An interception is shown at its target's
 * url, so its files are the target's too.
 */
function actionRoutePages(): Record<string, string[]> {
  const manifest = routeManifest()
  const absolute = (names: readonly string[]) =>
    names.flatMap((name) => {
      const component = components.get(name)

      return component ? [component.absPath] : []
    })
  const pages: Record<string, string[]> = {}
  const urlOf = (segments: unknown) => JSON.stringify(segments)

  for (const route of manifest.routes) {
    pages[route.component] = absolute([
      route.component,
      ...route.layouts,
      ...route.loadings,
      ...(route.errors ?? []),
      ...(route.notFounds ?? []),
      ...route.middleware,
      ...Object.values(route.slots),
      ...route.sections,
    ])
  }

  // An interception is a modal at its target's url, over the page it was
  // opened from: both are on screen, and an action from either is posted to
  // that url. So the target answers the interceptor's actions and those of
  // every page under the layout that holds its slot.
  const own = Object.fromEntries(Object.entries(pages).map(([page, files]) => [page, [...files]]))

  for (const intercept of manifest.intercepts ?? []) {
    const target = manifest.routes.find((route) => urlOf(route.segments) === urlOf(intercept.segments))

    if (!target) continue

    const holder = intercept.component.slice(0, intercept.component.indexOf('/@')) + '/layout'
    const under = manifest.routes.filter((route) => route.layouts.includes(holder))

    pages[target.component]!.push(
      ...absolute([intercept.component]),
      ...under.flatMap((route) => own[route.component] ?? []),
    )
  }

  const names = [...components.keys()]

  pages[''] = absolute(names.filter((name) => name === 'app/layout' || name === 'app/not-found'))

  return pages
}

/**
 * The table of pages to the actions each may be posted (actionRoutes.ts),
 * as a module the rsc entry imports.
 *
 * The graphs are the scan builds': [1/5] walks the server tree and [2/5] the
 * client side of it, both before [3/5] builds the bundle that embeds this.
 * Null in development and in the scans themselves: no finished graph, and
 * every action is allowed on every page.
 */
function actionRoutesPlugin(): Plugin {
  const capture = (ctx: {
    getModuleIds(): IterableIterator<string>
    getModuleInfo(id: string): { importedIds: readonly string[]; dynamicallyImportedIds: readonly string[] } | null
  }) => {
    const graph = new Map<string, string[]>()

    for (const id of ctx.getModuleIds()) {
      const info = ctx.getModuleInfo(id)

      graph.set(id, info ? [...info.importedIds, ...info.dynamicallyImportedIds] : [])
    }

    return graph
  }

  return {
    name: 'rsc-kit:action-routes',
    // The same question in development, asked of the graphs the dev server
    // holds so far: a warning where a build will answer 404. Here, in front,
    // because the engine may run in another worker that cannot see these
    // graphs. Per module rather than per export, and only what has loaded -
    // which is why it warns rather than refuses.
    configureServer(server) {
      const manager = resolvedConfig ? getPluginApi(resolvedConfig)?.manager : undefined

      if (!manager) return

      type Graph = { getModuleById(id: string): { importedModules: Set<{ id: string | null }> } | undefined }
      const graph = (name: string) =>
        (server.environments as Record<string, { moduleGraph: Graph } | undefined>)[name]?.moduleGraph
      const imported = (names: string[]) => (id: string) =>
        names.flatMap((name) =>
          [...(graph(name)?.getModuleById(id)?.importedModules ?? [])].flatMap((node) => (node.id ? [node.id] : [])),
        )
      const said = new Set<string>()

      // First in the stack: a framework's dev handler (Nitro's) answers every
      // request it is given and calls no next().
      const check = (req: import('node:http').IncomingMessage, _res: unknown, next: () => void) => {
        const id =
          req.method === 'POST'
            ? req.headers['x-rsc-action']
            : req.method === 'GET' && req.headers['x-rsc-query']
              ? new URL(req.url ?? '/', 'http://dev').searchParams.get('_rsc_query')
              : undefined

        if (typeof id !== 'string' || !id.includes('#')) return next()

        try {
          const path = new URL(req.url ?? '/', 'http://dev').pathname
          const page = matchRoute(routeManifest(), path, null)?.route.component ?? ''
          const files = actionRoutePages()[page] ?? []
          const serverReferences = new Map<string, string>()

          for (const [module, meta] of manager.serverReferences.metaMap) serverReferences.set(module, meta.referenceKey)

          const key = id.slice(0, id.indexOf('#'))
          const module = [...serverReferences].find(([, k]) => k === key)?.[0]
          const clientReferences = new Map<string, string[]>()

          for (const [module, meta] of Object.entries(
            manager.clientReferenceMetaMap as Record<string, { importId: string }>,
          )) {
            clientReferences.set(module, [...new Set([module, meta.importId])])
          }

          // The engine's own actions are every page's.
          const engines = module !== undefined && module.startsWith(packageDir)
          const reached = actionsReached(files, {
            server: imported(['rsc']),
            client: imported(['ssr', 'client']),
            serverReferences,
            clientReferences,
          })

          if (module !== undefined && !engines && !reached.includes(key + '#*') && !said.has(path + ' ' + id)) {
            said.add(path + ' ' + id)
            server.config.logger.warn(
              `[rsc-kit] ${id} was called at ${path}, whose page does not import it. ` +
                `Development answers it; a build answers 404 - import it in a file of this page, or call it from a page that does.`,
            )
          }
        } catch {
          // A check, never a reason a request fails.
        }

        next()
      }

      ;(server.middlewares as unknown as { stack: { route: string; handle: unknown }[] }).stack.unshift({
        route: '',
        handle: check,
      })
    },
    resolveId(id) {
      if (id === ACTION_ROUTES_ID) return '\0' + id
    },
    load(id) {
      if (id !== '\0' + ACTION_ROUTES_ID) return

      const manager = resolvedConfig ? getPluginApi(resolvedConfig)?.manager : undefined

      if (
        this.environment.mode !== 'build' ||
        !manager ||
        manager.isScanBuild ||
        !scannedGraphs.server ||
        !scannedGraphs.client
      ) {
        return 'export default null\n'
      }

      const { server, client } = scannedGraphs
      const serverReferences = new Map<string, string>()

      for (const [id, meta] of manager.serverReferences.metaMap) serverReferences.set(id, meta.referenceKey)

      const clientReferences = new Map<string, string[]>()

      for (const [id, meta] of Object.entries(manager.clientReferenceMetaMap as Record<string, { importId: string }>)) {
        clientReferences.set(id, [...new Set([id, meta.importId])])
      }

      const named = (environment: string) => (importer: string, imported: string) =>
        scannedNames[environment]?.get(importer.split('?')[0]!)?.get(imported.split('?')[0]!)

      const table = actionRoutes(actionRoutePages(), {
        server: (id) => server.get(id) ?? [],
        client: (id) => client.get(id) ?? [],
        names: (importer, imported, side) => named(side === 'server' ? 'rsc' : 'ssr')(importer, imported),
        serverReferences,
        clientReferences,
      })

      return `export default ${JSON.stringify(table)}\n`
    },
    transform: {
      order: 'pre',
      async handler(code, id) {
        if (this.environment.mode !== 'build' || !/\.[cm]?[jt]sx?(\?|$)/.test(id) || id.includes('\0')) return

        const manager = resolvedConfig ? getPluginApi(resolvedConfig)?.manager : undefined

        if (!manager?.isScanBuild || !/\bimport\b|\bexport\b/.test(code)) return

        let names: Map<string, Set<string>>

        try {
          const lang = /\.([cm]?)(tsx?|jsx?)(\?|$)/.exec(id)?.[2] as 'js' | 'jsx' | 'ts' | 'tsx'

          names = importedNames(parseAst(code, { lang }), code)
        } catch {
          return
        }

        const byId = new Map<string, string[]>()

        for (const [specifier, taken] of names) {
          const resolved = await this.resolve(specifier, id).catch(() => null)

          if (!resolved || resolved.external) continue

          const at = resolved.id.split('?')[0]!
          const all = new Set([...(byId.get(at) ?? []), ...taken])

          byId.set(at, [...all])
        }

        const environment = (scannedNames[this.environment.name] ??= new Map())

        environment.set(id.split('?')[0]!, byId)
      },
    },
    buildEnd() {
      if (this.environment.mode !== 'build') return

      const manager = resolvedConfig ? getPluginApi(resolvedConfig)?.manager : undefined

      if (!manager?.isScanBuild) return

      if (this.environment.name === 'rsc') scannedGraphs.server = capture(this as never)
      if (this.environment.name === 'ssr') scannedGraphs.client = capture(this as never)
    },
  }
}

/** `inner` as a path under `outer` - `["/x"]` - or nothing when it is not inside it. */
function insideOf(outer: string, inner: string): string[] {
  const path = relative(outer, inner).replace(/\\/g, '/')

  return path && !path.startsWith('..') && !isAbsolute(path) ? [`/${path}`] : []
}

/** Whether the app's Nitro exports `nitro/services`: the release candidate on. */
function nitroHasPublicServices(root: string): boolean {
  try {
    createRequire(join(root, 'package.json')).resolve('nitro/services')

    return true
  } catch {
    return false
  }
}

/**
 * A Nitro runtime plugin, so instrumentation.ts runs when the server starts.
 *
 * Nitro loads the rsc service at the first request, not at startup - so
 * without this, register() would run when the first visitor arrived, and a
 * bad environment would take down a server that had already reported itself
 * up. The plugin runs at app init and sends the service one request, which
 * loads the module; loading it begins register(), and the request waits for
 * it. Not on a Worker: there is no startup, and the first request is the
 * first chance to read a binding.
 */
/**
 * How the plugin reaches the ssr service. Nitro's release candidate made
 * `nitro/services` public and removed the virtual module the betas had, so an
 * app is answered with whichever its own Nitro has: a build importing the
 * other failed to resolve it, and the app could not build at all.
 */
function startupPlugin(publicServices: boolean): string {
  return (
    (publicServices
      ? `import { fetchService } from "nitro/services"

const ssr = { fetch: (request) => fetchService('ssr', request) }
`
      : `import { viteServices } from "#nitro/virtual/vite-services"

const ssr = viteServices.ssr
`) + STARTUP_PLUGIN
  )
}

const STARTUP_PLUGIN = `
export default function rscKitStartup() {
  if (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers') return

  // The ssr service is the one Nitro's renderer asks; its fetch imports the
  // rsc entry and hands the request on. The rsc service's own export is the
  // handler function, not a { fetch }, so it cannot be probed directly.
  if (!ssr) return

  // Two ways to fail, one outcome. register() rejecting is reported by the
  // module itself. instrumentation.ts throwing at import - an env schema
  // refusing - means the module never evaluated, so nothing in it can
  // report; the load rejects here instead. Either way a server that could
  // not bootstrap has nothing correct to serve, and says so and stops
  // rather than reporting itself up.
  ssr
    .fetch(new Request('http://rsc-kit.internal/_rsc/startup', { headers: { 'x-rsc-kit-startup': '1' } }))
    .then((response) => {
      if (!response.ok) throw new Error('the startup probe answered ' + response.status)
    })
    .catch((error) => {
      console.error('[rsc-kit] instrumentation.ts failed at startup:', error)

      if (typeof process !== 'undefined' && typeof process.exit === 'function') process.exit(1)
    })
}
`

/**
 * The process's NODE_ENV, when nobody set one: the mode the build baked in.
 *
 * The build replaces the expression `process.env.NODE_ENV` in the bundle, and
 * that is all it did - the running process had none. Code that read the
 * variable any other way read nothing: a typed env built from a spread of
 * `process.env` fell to its schema's `.default('development')`, and a Stripe
 * webhook that skipped live events outside production answered every live
 * event 200 "skipped" for five weeks. Next sets it in the process; so does
 * this, so the bundle and the process cannot disagree.
 *
 * Never over a value someone set. Not written as \`process.env.NODE_ENV\`:
 * Nitro replaces that expression too, and an assignment to a string literal
 * is a syntax error.
 */
export function nodeEnvPlugin(mode: 'development' | 'production'): string {
  return `const env = typeof process === "undefined" ? undefined : process.env;
if (env && !env.NODE_ENV) env.NODE_ENV = ${JSON.stringify(mode)};
export default () => {};
`
}

/**
 * A Nitro runtime plugin, so a rollout stops a server cleanly.
 *
 * On SIGTERM - a rollout, docker stop - srvx stops taking connections and
 * gives in-flight requests SERVER_SHUTDOWN_TIMEOUT seconds (5) to finish, and
 * Nitro waits the same window for its own shutdown work, running tasks
 * included, then calls its `close` hooks. Neither exits: the process ends only
 * once nothing holds it open, and an app with a database pool or a queue
 * client always has something, so it waited for its SIGKILL and lost the log
 * lines written meanwhile. On `close` this calls instrumentation.ts's
 * shutdown() if the app has one - bounded, so a close that hangs cannot hold
 * the pod - and exits.
 *
 * The signal is still listened for, as a fallback: srvx leaves the signals
 * alone when CI or TEST is set, and a preset that does not run Nitro's close
 * hooks never calls them. Then the drain window is waited out, as before Nitro
 * had the hook. Whichever comes first stops the server, once.
 *
 * RSC_SHUTDOWN_TIMEOUT bounds shutdown(), as it bounds a command's;
 * SERVER_SHUTDOWN_TIMEOUT is srvx's and Nitro's, read here only for the
 * fallback. Unref'd throughout: an app with nothing open exits the moment the
 * drain ends. Built servers only - not a Worker, which has no process to
 * signal, and not the dev server or the build, where Ctrl+C should stop at
 * once.
 */
export const SHUTDOWN_PLUGIN = `export default function rscKitShutdown(nitroApp) {
  if (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers') return
  if (typeof process === 'undefined' || typeof process.once !== 'function') return

  const unref = (timer) => (timer && typeof timer.unref === 'function' ? timer.unref() : timer)
  let stopping = false

  const stop = () => {
    if (stopping) return
    stopping = true

    const hook = globalThis.__rscKitShutdown
    const limit = (Number(process.env.RSC_SHUTDOWN_TIMEOUT) || 10) * 1000

    Promise.race([
      Promise.resolve().then(() => (typeof hook === 'function' ? hook() : undefined)),
      new Promise((resolve) => unref(setTimeout(resolve, limit))),
    ])
      .catch((error) => console.error('[rsc-kit] instrumentation.ts shutdown() failed:', error))
      .finally(() => process.exit(0))
  }

  nitroApp?.hooks?.hook('close', stop)

  let signalled = false
  const fallback = () => {
    if (signalled) return
    signalled = true
    unref(setTimeout(stop, (Number(process.env.SERVER_SHUTDOWN_TIMEOUT) || 5) * 1000 + 1000))
  }

  process.once('SIGTERM', fallback)
  process.once('SIGINT', fallback)
}
`

/**
 * The Nitro rsc-kit is built against, and the oldest it runs on. Nitro 3
 * numbers its prereleases by date (3.0.YYMMDD-tag), and a semver peer range
 * cannot hold that: `>=3.0.261211-rc` refuses every later rc as a mismatch.
 */
export const NITRO_VERSION = '3.0.261211-rc'

/** What to say when an app's Nitro is older than NITRO_VERSION, or null. */
export function nitroVersionProblem(version: string | undefined): string | null {
  const day = (v: string) => /^3\.0\.(\d{6})(?:-|$)/.exec(v)?.[1]
  const found = version && day(version)

  // Plain 3.0.0 is not newer: it is an older release that npm sorts below the
  // dated ones, builds without complaint and answers 404 to every route (see
  // "Why nitro is pinned"). Only a 3.1 or a 4 would be past the dated ones.
  const later = /^(\d+)\.(\d+)\./.exec(version ?? '')
  const past = later !== null && (Number(later[1]) > 3 || (Number(later[1]) === 3 && Number(later[2]) >= 1))

  if (!version || past || (found && Number(found) >= Number(day(NITRO_VERSION)))) return null

  return (
    `[rsc-kit] nitro ${version} is older than ${NITRO_VERSION}, the version rsc-kit builds with. ` +
    `Set "nitro": "${NITRO_VERSION}" in package.json and install again.`
  )
}

interface NitroModuleHost {
  meta?: { version?: string }
  options: {
    dev?: boolean
    plugins?: string[]
    virtual?: Record<string, string | (() => string)>
    /** Packages Nitro traces into .output/server/node_modules rather than bundling. */
    traceDeps?: (string | RegExp)[]
    /** Precompressed .gz/.br beside every public asset, served by Nitro with the encoding. */
    compressPublicAssets?: boolean | Record<string, unknown>
    preset?: string
    output: { dir?: string; serverDir: string; publicDir?: string }
    baseURL?: string
    buildDir: string
    rollupConfig?: Record<string, unknown>
    routeRules?: Record<string, unknown>
  }
  hooks: {
    hook(name: 'compiled', fn: () => void | Promise<void>): void
    hook(name: 'build:config', fn: (nitro: unknown, config: NitroBuildConfig) => void): void
  }
}

/** Nitro's build:config argument: the server bundle's config, keyed by the bundler that builds it. */
interface NitroBuildConfig {
  rollup?: NitroBundlerConfig
  rolldown?: NitroBundlerConfig
}

/** What of Nitro's server bundle config the commands entry changes. */
interface NitroBundlerConfig {
  input?: string | string[] | Record<string, string>
  output?: { entryFileNames?: string | ((chunk: { facadeModuleId: string | null }) => string) }
}

/**
 * One dev-server restart at a time, and none lost.
 *
 * Vite answers a restart asked for while one is running with the running
 * one's promise. The route table that restart reads was already written, so
 * a second page added a moment after the first was a 404 until something
 * else restarted the server. A restart asked for while one runs becomes one
 * more, after it. On globalThis because a restart re-imports the config, and
 * this must outlive the plugin instance that started it.
 */
const RESTARTS = Symbol.for('rsc-kit.dev-restarts')

function restartOnce(server: ViteDevServer): void {
  const holder = globalThis as { [RESTARTS]?: { running: boolean; again: boolean } }
  const state = (holder[RESTARTS] ??= { running: false, again: false })

  if (state.running) {
    state.again = true
    return
  }

  state.running = true

  void (async () => {
    try {
      do {
        state.again = false
        await server.restart()
      } while (state.again)
    } finally {
      state.running = false
    }
  })()
}

/**
 * What Vite starts on listen, started before a restarted server renders.
 *
 * Nitro's dev runner imports the ssr and rsc entries as soon as a restarted
 * server exists, which is before it listens - and two things Vite does only
 * on listen were therefore missing for whatever that import transformed.
 *
 * The client's buildStart, where vite:css registers its CSS-modules cache for
 * the new config: a stylesheet transformed first failed every request with
 * "cssModulesCache.get(config).get". And each environment's dependency
 * optimizer: resolved before it was initialised, react-dom/server came from
 * node_modules and the app's react from the optimized copy - two Reacts, and
 * every page failed with "resolveDispatcher().useEffect". Both lasted until
 * dev was restarted by hand. Both calls are idempotent, so Vite's own on
 * listen become no-ops.
 *
 * Its own plugin, ordered post, and not the first lines of the engine's
 * configureServer: waiting there let a transform run before plugin-rsc had
 * been handed the server ("reading 'environments'" of undefined).
 */
function startedBeforeAnythingRenders(): Plugin {
  return {
    name: 'rsc-kit:started-before-anything-renders',
    apply: 'serve',
    configureServer: {
      order: 'post',
      async handler(server) {
        await server.environments?.client?.pluginContainer.buildStart()

        await Promise.all(
          Object.values(server.environments ?? {}).map((environment) => environment.depsOptimizer?.init()),
        )
      },
    },
  }
}

/**
 * Where NODE_ENV=development came from, and what to do about it.
 *
 * Vite reads NODE_ENV from its env files in this order, later winning, and
 * only when the process did not already set it - so the last file that
 * names it is the one that decided. No file naming it means the shell or
 * `--mode` did.
 */
function nodeEnvSetIn(mode: string, envDir?: string | false): string | null {
  const files = ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`]
  let culprit: string | null = null

  // The project's root, not Vite's: this plugin points Vite's root at the
  // build directory, and the app's .env is read from the project root - by
  // Nitro's dotenv loading into process.env, and by Vite where envDir says
  // so. Both places are looked at; the project's is where the file is.
  const dirs = [...new Set([projectRoot, envDir || projectRoot])]

  for (const dir of dirs)
    for (const name of files) {
      const path = join(dir, name)

      if (!existsSync(path)) continue

      const lines = readFileSync(path, 'utf-8').split('\n')
      const at = lines.findIndex((line) => /^\s*(?:export\s+)?NODE_ENV\s*=/.test(line))

      if (at !== -1) culprit = `${path}:${at + 1}`
    }

  return culprit
}

/**
 * The PUBLIC_ variables an app still sets, and where each one is set.
 *
 * PUBLIC_ was a client prefix beside VITE_ until 0.22. An app that sets one
 * expects it in the browser, and most read it through a validated env object
 * rather than import.meta.env, so no source scan sees the read: in the
 * browser the value was simply gone, and a required one threw from the
 * validator on the first page that imported it. The variables themselves are
 * the signal. Same files, same order and same directories as nodeEnvSetIn;
 * a name only in the process environment is reported as such.
 */
export function publicVariablesSet(
  mode: string,
  envDir?: string | false,
  environment: Record<string, string | undefined> = process.env,
): { name: string; where: string }[] {
  const files = ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`]
  const found = new Map<string, string>()
  const dirs = [...new Set([projectRoot, envDir || projectRoot])].filter((dir): dir is string => !!dir)

  for (const dir of dirs)
    for (const file of files) {
      const path = join(dir, file)

      if (!existsSync(path)) continue

      readFileSync(path, 'utf-8')
        .split('\n')
        .forEach((line, at) => {
          const name = /^\s*(?:export\s+)?(PUBLIC_[A-Za-z0-9_]+)\s*=/.exec(line)?.[1]

          if (name) found.set(name, `${path}:${at + 1}`)
        })
    }

  for (const name of Object.keys(environment)) {
    if (name.startsWith('PUBLIC_') && !found.has(name)) found.set(name, 'the environment')
  }

  return [...found].map(([name, where]) => ({ name, where }))
}

function refusePublicVariables(set: { name: string; where: string }[]): string {
  return (
    '[rsc-kit] Only VITE_ variables reach the browser; PUBLIC_ stopped being a client prefix in 0.22. ' +
    'These are still set, and would be undefined in the browser:\n\n' +
    set.map(({ name, where }) => `  ${name} (${where}) -> VITE_${name.slice('PUBLIC_'.length)}`).join('\n') +
    "\n\nRename each where it is set and where it is read - an env schema's clientPrefix and client " +
    'keys included.'
  )
}

/**
 * A build with no Nitro has no server. rscKit() hands its server handler to
 * Nitro (`serverHandler: false` below), so without nitro() the build finishes,
 * writes bundles and a route table, and there is nothing to run them: no
 * `.output/`, no error, and a deploy that serves nothing.
 *
 * The engine's own suite builds fixtures it only reads, and says so with
 * RSC_WITHOUT_NITRO=1 (internal/build sets it). Not a documented switch.
 */
/** @internal */
export function missingNitroMessage(plugins: readonly { name: string }[]): string | null {
  if (process.env.RSC_WITHOUT_NITRO === '1') return null
  if (plugins.some((plugin) => plugin.name === 'nitro:main')) return null

  return (
    '[rsc-kit] vite build has no nitro() plugin, so it would write bundles and no server to run them. ' +
    "Nitro builds the server around rscKit()'s routes. Add it to vite.config.ts, before rscKit():\n\n" +
    "  import { nitro } from 'nitro/vite'\n\n" +
    "  plugins: [nitro({ preset: 'node', serveStatic: 'inline' }), rscKit()]\n\n" +
    'and install it: npm install nitro (the version rsc-kit builds with is ' +
    NITRO_VERSION +
    '). ' +
    'The preset is where it runs: node, bun, cloudflare_module, vercel - see docs.rsc-kit.dev/hosts/where-it-runs.'
  )
}

function refuseDevelopmentBuild(config: ResolvedConfig): string {
  const culprit = nodeEnvSetIn(config.mode, config.envDir)

  return (
    '[rsc-kit] vite build is running as a development build, and the output cannot work: ' +
    "the pages are compiled against React's development JSX runtime (jsxDEV), the server " +
    "bundles carry React's production build, and every route fails to render.\n\n" +
    (culprit
      ? `NODE_ENV=development is set in ${culprit}. Remove that line - Vite sets NODE_ENV ` +
        'itself: development under `vite`, production under `vite build`.'
      : `NODE_ENV is "${process.env.NODE_ENV ?? ''}" from the environment or --mode ` +
        '(mode: ' +
        JSON.stringify(config.mode) +
        '). Build with NODE_ENV=production, or unset it.')
  )
}

export function rscKit(options: RscKitOptions = {}): PluginOption[] {
  resolvePaths(options)

  const serverExternals: (string | RegExp)[] = [
    ...RUNTIME_BUILTINS,
    ...[...DEFAULT_SERVER_EXTERNALS, ...(options.serverExternalPackages ?? [])].map(externalPackage),
  ]

  // Dependencies with a "use client" file that plugin-rsc would leave
  // external, because they never declared react as a peer. Bundled into the
  // server graphs so the directive is read, the same as a package that did.
  const bundledClientPackages = clientPackages(projectRoot)

  for (const name of bundledClientPackages) {
    console.warn(
      `[rsc-kit] bundling ${name}: it has "use client" files but does not declare react ` +
        'as a peer dependency, so its components would otherwise run on the server.',
    )
  }

  const routesPlugin: Plugin & { nitro?: unknown } = {
    name: 'rsc-kit',

    // For rsc-kit-typegen --check: every file the config step writes that an
    // app might commit, so a stale one can be named.
    api: {
      /**
       * What a build of this app will produce, known before building: for a
       * deploy that has to plan - a binary or a folder, which script to run -
       * before anything exists. `rsc-kit info --json` prints it; the build
       * writes the same thing to .output/rsc-kit.json as it finishes.
       */
      info(): { version: string; output: string; dir?: string; compile?: string; binary?: string } {
        return output === 'export'
          ? { version: PACKAGE_VERSION, output: 'export', dir: relative(projectRoot, exportPath) }
          : { version: PACKAGE_VERSION, output: 'server', ...compileStep(projectRoot) }
      },
      /** Where the app's source is: forms/ and server-actions/ are under it. */
      sourceDir(): string {
        return sourceDir
      },
      generatedFiles(): string[] {
        return [
          join(projectRoot, HOST_FILE),
          ...tsFilesUnder(join(sourceDir, HOST_ACTIONS_DIR)),
          // The type declarations only: the folder also holds the build's
          // own output - the route table, its report, the server entries -
          // which nobody commits and --check has no business comparing.
          ...(existsSync(typesDir)
            ? readdirSync(typesDir)
                .filter((name) => name.endsWith('.d.ts') || name === PAGE_CHECKS)
                .map((name) => join(typesDir, name))
            : []),
        ]
      },
    },

    // A Nitro module, which Nitro's Vite plugin collects from any plugin
    // that carries one. Only for a built server: the dev server evaluates
    // the entry through Vite's runner when it is first asked for, and there
    // is no earlier moment to offer.
    nitro: {
      name: 'rsc-kit',
      setup(nitro: NitroModuleHost) {
        const outdated = nitroVersionProblem(nitro.meta?.version)

        if (outdated) throw new Error(outdated)

        if (nitro.options.dev) return

        nitroPreset = nitro.options.preset ?? null
        nitroBuilding = true
        nitroOutput = {
          dir: nitro.options.output.dir ?? dirname(nitro.options.output.serverDir),
          serverDir: nitro.options.output.serverDir,
          publicDir: nitro.options.output.publicDir ?? join(dirname(nitro.options.output.serverDir), 'public'),
        }

        // The commands that did not ask for register() are an entry of the
        // rsc environment that Nitro would leave behind: it bundles the
        // server from the environment's main entry only. Given to it as an
        // entry of the server bundle, it is written beside the server's
        // `_ssr/rsc.mjs` and shares its chunks - without importing the entry
        // that imports instrumentation.ts.
        nitro.hooks.hook('build:config', (_nitro, built) => {
          const config = built.rollup ?? built.rolldown

          if (!config || !buildCommands().some((command) => !command.instrumented)) return

          const file = join(nitro.options.buildDir, 'vite', 'services', 'rsc', BARE_COMMANDS_ENVIRONMENT + '.js')
          const input = config.input
          const names = config.output?.entryFileNames

          config.input = {
            ...(typeof input === 'string'
              ? { index: input }
              : Array.isArray(input)
                ? Object.fromEntries(input.map((entry, i) => [i ? 'index' + i : 'index', entry]))
                : input),
            [BARE_COMMANDS_ENVIRONMENT]: file,
          }
          config.output = {
            ...config.output,
            entryFileNames: (chunk) =>
              chunk.facadeModuleId === file
                ? '_ssr/' + BARE_COMMANDS_ENVIRONMENT + '.mjs'
                : typeof names === 'function'
                  ? names(chunk)
                  : (names ?? 'index.mjs'),
          }
        })

        // The entry a command runs from, beside the server it does not start.
        // Written once Nitro has assembled the output, because it names a
        // file Nitro places: if that moves, the build says so rather than a
        // release step finding out.
        nitro.hooks.hook('compiled', async () => {
          if (buildCommands().length === 0) return

          const serverDir = nitro.options.output.serverDir

          if (!existsSync(join(serverDir, '_ssr', 'rsc.mjs'))) {
            throw new Error(
              `[rsc-kit] src/commands runs from ${join(serverDir, '_ssr', 'rsc.mjs')}, and Nitro did not write it there. ` +
                "Nitro's output layout changed; the commands entry needs to follow it.",
            )
          }

          if (
            buildCommands().some((command) => !command.instrumented) &&
            !existsSync(join(serverDir, '_ssr', BARE_COMMANDS_ENVIRONMENT + '.mjs'))
          ) {
            throw new Error(
              `[rsc-kit] The commands that do not ask for register() run from ${join(serverDir, '_ssr', BARE_COMMANDS_ENVIRONMENT + '.mjs')}, and Nitro did not write it there. ` +
                "Nitro's output layout changed; the commands entry needs to follow it.",
            )
          }

          writeFileSync(join(serverDir, 'commands.mjs'), commandsEntrySource(commandEntryOptions()))
        })

        // A binary carries what the server would read from node_modules. Once
        // Nitro has traced the native packages there, the compile entry is
        // pointed at a copy of the server that loads them from disk. See
        // native.ts. Building for the compile script and missing the target's
        // packages is a failure: the binary would start and die on the first
        // import of one. Any other build only says so.
        if (!nitro.options.preset?.startsWith('cloudflare')) {
          nitro.hooks.hook('compiled', async () => {
            const native = await import('./native.js')
            const script = compileScript(projectRoot)
            const target = native.targetPlatform(script)
            const tree = native.writeCompileTree({
              serverDir: nitro.options.output.serverDir,
              projectRoot,
              target,
              parse: (code) => parseAst(code),
              named: options.serverExternalPackages ?? [],
            })

            if (!tree) return

            if ('missing' in tree) {
              const message = native.missingMessage(tree.missing, target, native.hostPlatform())

              if (process.env.npm_lifecycle_event === 'compile') throw new Error(message)

              // A compile step that runs after this build - compile:binary,
              // or a deploy's - must fail too, and bun build reads nothing of
              // the build but this entry: it names the message as an import
              // that cannot resolve, and stops there. Relative, so it is never
              // looked up as a package.
              writeFileSync(
                join(nitro.options.output.serverDir, 'compile.mjs'),
                `import ${JSON.stringify('./' + message.replace(/\s+/g, ' '))};\n`,
              )

              log(
                message
                  .replace(/^\[rsc-kit\] /, '')
                  .replace('The binary is compiled', 'A binary compiled now would be'),
              )
              return
            }

            log(
              `native packages: ${tree.packages.join(', ')} (${tree.files} files) travel inside the binary, written to disk on its first start`,
            )
          })
        }

        // .output/files.json: what a server in front may answer from disk
        // before the app runs - see filesManifest.ts. The stored pages a
        // Workers build copies into the public directory (the hook below)
        // are read through a binding, never served: left out by name, not
        // by running first.
        //
        // Written to Nitro's output directory - `.output` on node, bun and
        // Workers, `.vercel/output` on Vercel, `.output` at the app root when
        // the output directory is the public one (Cloudflare Pages) - never
        // beside the server bundle, which on some presets is a function
        // directory. A file's
        // path is its url: Nitro serves `<publicDir>/x` at `<baseURL>/x`, and
        // most presets nest the public directory under the base url, so
        // `root` is that directory with the base taken back off.
        nitro.hooks.hook('compiled', async () => {
          const { filesManifest, nitroRouteRules } = await import('./filesManifest.js')
          const { ASSETS_PREFIX } = await import('./files.js')
          const publicDir =
            nitro.options.output.publicDir ??
            join(nitro.options.output.dir ?? dirname(nitro.options.output.serverDir), 'public')
          const outputDir = deployManifestDir(projectRoot, {
            dir: nitro.options.output.dir ?? dirname(nitro.options.output.serverDir),
            publicDir,
          })
          const baseURL = (nitro.options.baseURL ?? '/').replace(/\/+$/, '')
          const publicRoot =
            baseURL &&
            publicDir
              .replace(/[\\/]+$/, '')
              .replace(/\\/g, '/')
              .endsWith(baseURL)
              ? publicDir.replace(/[\\/]+$/, '').slice(0, -baseURL.length)
              : baseURL
                ? null
                : publicDir
          const leftOut: string[] = []
          const manifest = filesManifest(
            publicRoot === null ? join(outputDir, '-no-files-') : publicDir,
            nitro.options.routeRules,
            {
              root: relative(outputDir, publicRoot ?? publicDir).replace(/\\/g, '/') || '.',
              exclude: [
                `/${ASSETS_PREFIX(NITRO_STATIC_DIR)}`,
                // A platform's own configuration, which it reads and never
                // serves: Workers and Netlify take `_headers` and `_redirects`
                // from the public directory, Pages `_routes.json`.
                '/_headers',
                '/_redirects',
                '/_routes.json',
                '/.assetsignore',
                // The server itself, where a preset builds it inside the public
                // directory - Cloudflare Pages' `_worker.js`.
                ...insideOf(publicDir, nitro.options.output.serverDir),
              ],
              baseURL,
              resolve: await nitroRouteRules(projectRoot, nitro.options.routeRules, baseURL),
              onLeftOut: (path, why) => leftOut.push(`${path} (${why})`),
            },
          )

          // A public directory not under its base url cannot be served by
          // joining a root and a url path: nothing is listed, and every
          // request goes to the app.
          if (publicRoot === null)
            log(`files.json lists no files: the public directory ${publicDir} is not under the base url ${baseURL}`)
          if (leftOut.length) {
            log(
              `files.json leaves ${leftOut.length} file${leftOut.length === 1 ? '' : 's'} to the app, under route rules a server in front cannot follow: ${leftOut.slice(0, 5).join(', ')}${leftOut.length > 5 ? ', ...' : ''}`,
            )
          }

          mkdirSync(outputDir, { recursive: true })
          writeFileSync(join(outputDir, 'files.json'), JSON.stringify(manifest, null, 2) + '\n')
        })

        // On Workers the stored pages ride the static assets, not the bundle.
        // Copied once Nitro has listed its public files, so the copies are
        // not in that list: a path in it is served as an asset before the
        // Worker runs, and a stored page of a guarded route would then be
        // public. Off the list and behind run_worker_first, a request for
        // one reaches the app, which has no such route, and the pages are
        // read only through the binding. See ASSETS_PREFIX in files.ts.
        if (nitro.options.preset?.startsWith('cloudflare')) {
          nitro.hooks.hook('compiled', async () => {
            const { storedPagesToAssets } = await import('./files.js')
            const serverDir = nitro.options.output.serverDir
            const publicDir = nitro.options.output.publicDir ?? join(dirname(serverDir), 'public')
            const copied = await storedPagesToAssets(
              join(serverDir, NITRO_STATIC_DIR),
              publicDir,
              join(serverDir, 'wrangler.json'),
            )

            if (copied > 0) log(`stored pages: ${copied} files uploaded as assets, read through the ASSETS binding`)
          })
        }

        // External at Nitro's layer too. The Vite build leaves these as
        // imports, and Nitro would then bundle them into its own chunks -
        // which for a native package fails at load, and for a polyfill like
        // reflect-metadata runs it after the chunk that checks for it.
        // Traced, each is copied into .output/server/node_modules and
        // imported by the built server the way its author expected.
        // Only the ones the server imports: named, sharp installed for a
        // script and playwright for the e2e tests were in every build -
        // and, compiled, written to disk on the binary's first start.
        // And the polyfills, by pattern: bundled, one merged into the chunk
        // of the dependency that checks for it, after that chunk's imports -
        // and the server did not boot. External, the entry's import of it
        // comes first. See polyfillsToTrace.
        nitro.options.traceDeps = [
          ...(nitro.options.traceDeps ?? []),
          ...[...DEFAULT_SERVER_EXTERNALS, ...(options.serverExternalPackages ?? [])].map(tracedPackage),
          ...polyfillsToTrace(FIRST_POLYFILLS, projectRoot),
        ]

        // The assets, precompressed at build and served with their encoding
        // by Nitro's own static handler; the host gzips the rest as it
        // answers. Between them a bun or node server answering the internet
        // by itself sends nothing raw. A config that set this keeps it.
        // Nitro's default is a literal false, so ?? would not do; an object
        // is a configuration and is kept.
        if (typeof nitro.options.compressPublicAssets !== 'object') nitro.options.compressPublicAssets = true

        nitro.options.virtual ??= {}

        // The worker script is never cached by heuristics. It was served
        // with no Cache-Control at all, and a browser keeps such a file for a
        // tenth of its age: a deploy's new worker then installs the previous
        // deploy's list against the new server, every file 404s, and the
        // install fails - leaving the old worker in charge, serving the old
        // documents, for as long as the browser holds the script.
        //
        // And the other files the build writes under a fixed name: the app's
        // own worker code the worker imports (src/app/sw.js, served as
        // /sw-app.js - kept by a heuristic it is the old code inside the new
        // worker), the web app manifest, and the icons, splash screens and
        // share images under /_app/, which hold nothing fingerprinted. Each
        // revalidates; its ETag makes that a 304. The app's own public/ files
        // are its own to decide. A rule the app set for one of these paths
        // keeps its headers over these.
        const revalidate = { 'cache-control': 'public, max-age=0, must-revalidate' }
        const rules = (nitro.options.routeRules ?? {}) as Record<string, { headers?: Record<string, string> }>

        nitro.options.routeRules = { ...rules }

        for (const path of ['/sw.js', '/sw-app.js', '/manifest.webmanifest', `${ASSET_BASE}/**`]) {
          // Spelled with max-age=0 rather than no-cache: a CDN's browser
          // cache TTL - Cloudflare's, four hours - applies where the origin
          // names no max-age, and rewrote no-cache to max-age=14400; a
          // max-age of zero it leaves alone, as it leaves the documents'.
          nitro.options.routeRules[path] = {
            ...(rules[path] ?? {}),
            headers: { ...revalidate, ...(rules[path]?.headers ?? {}) },
          }
        }

        // The names of functions survive Nitro's bundle. The pages were
        // prerendered against Vite's own server bundles, where a dependency
        // is loaded from node_modules under the names it was written with;
        // Nitro then bundles that dependency into the server, and renames a
        // function whose name collides with another's - J becomes J2 - and
        // `name` follows the identifier. React's resume of a stored shell
        // compares the component names it recorded with the ones it meets,
        // and a renamed one is "Expected the resume to render <J> in this
        // slot but instead it rendered <J2>", on every request, with the
        // hole rendered in the browser instead. keepNames pins `name` to
        // what the source said, whatever the identifier became.
        nitro.options.rollupConfig = {
          ...(nitro.options.rollupConfig ?? {}),
          output: {
            keepNames: true,
            ...((nitro.options.rollupConfig as { output?: object } | undefined)?.output ?? {}),
          },
        } as never

        // A polyfill a dependency checks for at module evaluation, loaded
        // before any service. The bundler places an external import after
        // the chunk imports of the module that had it, whatever the source
        // said, so reflect-metadata came up after tsyringe (under
        // @peculiar/x509, under @simplewebauthn/server) - by luck survivable
        // run as a directory, fatal compiled into a binary. A Nitro plugin
        // is evaluated by the entry itself, and the services that carry the
        // app are loaded lazily after it; imported by file, the polyfill is
        // inlined there and runs first wherever the server runs. Only for a
        // project whose graph has it.
        const polyfills = FIRST_POLYFILLS.map((name) => packageEntryInGraph(projectRoot, name)).filter(
          (entry): entry is string => entry !== null,
        )

        if (polyfills.length) {
          nitro.options.virtual['#rsc-kit/polyfills'] =
            polyfills.map((entry) => `import ${JSON.stringify(entry)};`).join('\n') + '\nexport default () => {};\n'
          nitro.options.plugins = ['#rsc-kit/polyfills', ...(nitro.options.plugins ?? [])]
        }

        // Before every other plugin, the polyfills too: any of them may read
        // it. Its source is asked for when Nitro bundles, after Vite has
        // resolved the mode.
        nitro.options.virtual['#rsc-kit/node-env'] = () => nodeEnvPlugin(builtNodeEnv)
        nitro.options.plugins = ['#rsc-kit/node-env', ...(nitro.options.plugins ?? [])]

        // Every built server, instrumentation.ts or not: the hang it prevents
        // is any open connection, wherever the app opened it.
        if (!nitro.options.dev) {
          nitro.options.virtual['#rsc-kit/shutdown'] = SHUTDOWN_PLUGIN
          nitro.options.plugins = [...(nitro.options.plugins ?? []), '#rsc-kit/shutdown']
        }

        if (!instrumentationFile()) return

        nitro.options.virtual['#rsc-kit/startup'] = startupPlugin(nitroHasPublicServices(projectRoot))
        nitro.options.plugins = [...(nitro.options.plugins ?? []), '#rsc-kit/startup']
      },
    },

    async config(_config, env) {
      // One dev server per app - see devLock.ts. Here, the first hook, and
      // not in configureServer: waiting there, other plugins carried on
      // around it - Nitro imported the entries before plugin-rsc had its
      // server, and the failed import answered every request with a 500
      // once this one started. Before any environment exists nothing runs.
      // Not for rsc-kit-typegen, which runs this hook to write the types and
      // is no dev server: it shares no pre-bundle and no hot file with one.
      // Behind the lock it waited for the running server to stop - forever,
      // to an agent or CI running a typecheck beside `vite dev`.
      if (env.command === 'serve' && !env.isPreview && !(env as { rscKitTypegen?: boolean }).rscKitTypegen) {
        const lockDir = join(projectRoot, 'node_modules', '.vite')
        const holder = claimDevServer(lockDir)

        if (holder) {
          const waits = !startedAtATerminal()

          log(secondDevServerMessage(projectRoot, holder, waits).replace(/^\[rsc-kit\] /, ''))

          // A person at a terminal is told and let go; see devLock.ts.
          if (!waits) process.exit(1)

          await waitForDevServer(lockDir)
          log('the other dev server stopped — starting this one')
        }

        // Released when the process exits, never when its http server
        // closes: a restart opens the new server before closing the old.
        if (!devLockDir) {
          devLockDir = lockDir
          process.once('exit', () => releaseDevServer(lockDir))
        }
      }

      // Here and not only in configResolved: the entries below are written
      // in this hook, and the 404's policy in them is dev's or the build's.
      devServer = env.command === 'serve'
      runHostManifest(options, env.command === 'build')

      if (!existsSync(appDir)) {
        throw new Error(`[rsc-kit] No app directory at ${appDir} — nothing to build.`)
      }

      // Both maps, not one: the config hook runs again when the config
      // changes under a dev server, and a route.ts or a synthesised
      // robots.txt left over from the previous run read as a duplicate.
      commandsFound = null
      components.clear()
      apiRoutes.clear()
      discover(appDir)
      registerMetadataRoutes(appDir)
      registerOpenApiRoutes()

      // A file in public/ answered in place of the app's own - Laravel's
      // empty favicon.ico and robots.txt. Once per message: this hook runs
      // again on every dev restart.
      for (const shadowed of shadowedRootFiles(appDir, join(projectRoot, 'public'))) {
        const message = shadowedRootFileMessage(shadowed, projectRoot)

        if (!saidShadowed.has(message)) {
          saidShadowed.add(message)
          console.warn(message)
        }
      }
      siteHosts = ownHosts(rootMetadataBase(appDir), hostsOption)

      // Silent when it worked. The names were printed on every dev start and
      // every build — thirty of them for a middling app, above the output that
      // actually says something, and the build's classification table lists
      // every route anyway.
      //
      // Nothing found is the case worth a word, because the app still builds:
      // a server with no routes answers 404 to everything, which reads as a
      // routing bug rather than as an empty directory. Fatal for a build,
      // said out loud for a dev server — where deleting the last page while
      // editing is a state to pass through, not to be thrown out of.
      if (components.size === 0) {
        const message =
          `No routes under ${appDir}. A directory with a page.tsx in it is a route; ` +
          'without one there is nothing to serve.'

        if (env.command === 'build') throw new Error(`[rsc-kit] ${message}`)

        log(message)
      }

      const notClient = validateErrorBoundaries()

      if (notClient.length) {
        throw new Error(
          '[rsc-kit] An error.tsx must be a client component.\n\n' +
            notClient.join('\n') +
            "\n\nAdd 'use client' at the top. It is rendered inside an error boundary and is\n" +
            'handed a reset() callback to call, neither of which a server component can do.',
        )
      }

      const loadingErrors = validateLoadingBoundaries()

      if (loadingErrors.length) {
        throw new Error(
          '[rsc-kit] A page that blocks before it can paint needs a loading.tsx boundary.\n\n' +
            loadingErrors.join('\n') +
            '\n\nAdd loading.tsx in the page directory (or a parent), or move the slow work\n' +
            'into a child component wrapped in its own <Suspense> so the page can paint.',
        )
      }

      // Before the entries, because the app's own source imports these and the
      // module graph is walked as soon as this hook returns.
      const manifest = routeManifest()

      writeHostBindings(manifest)

      // Not emptied first: a dev server may be running from these very
      // files, and a build beside it deleting them reloaded it mid-render.
      // The names are fixed, so nothing stale is left to clear.
      mkdirSync(genDir, { recursive: true })

      // Where a url this server does not own is handed on. Resolved exactly as
      // host calls resolve their endpoint, from the app's own .env, so the two
      // cannot end up pointing at different backends. Development only: a
      // build's server.ts decides this for itself.
      const backendEnv = loadEnv(env.mode, projectRoot, '')

      // Only a backend this server could actually call. The shared secret is
      // what makes one a backend rather than a url that happens to be in the
      // environment — APP_URL is not a Laravel-only name, and a JavaScript
      // host that sets it for its own reasons must not find its 404s being
      // posted to it. Host calls gate on exactly the same pair, so the two
      // cannot end up disagreeing about whether a backend is there.
      //
      // Naming devFallback explicitly opts in regardless: someone who wrote
      // the address down means it.
      const detected = backendFromEnv(backendEnv, hostCallOptions)?.origin ?? ''

      // false turns forwarding off. A string from the config is fixed; what
      // the env says is only the dev server's - a build reads its backend at
      // runtime and bakes nothing in, so a binary is not tied to the machine
      // that built it.
      // Forwarding is for an app with a backend, and whether it has one is
      // in its own files - rsc-host.json, a hostManifest, a hostCall - not in
      // whatever environment it happened to be built in. A JavaScript-only
      // app gets no forwarding code at all; it is the backend.
      const declaresBackend = Boolean(
        options.hostManifest || options.hostCall || existsSync(join(projectRoot, HOST_FILE)),
      )
      const fallbackOrigin: string | false =
        options.devFallback === false
          ? false
          : typeof options.devFallback === 'string'
            ? options.devFallback
            : env.command === 'build'
              ? declaresBackend
                ? ''
                : false
              : detected || (declaresBackend ? '' : false)

      writeGenerated(
        join(genDir, 'entry.rsc.tsx'),
        generateEntryRsc(fallbackOrigin, env.command === 'build' && existsSync(join(sourceDir, 'commands'))),
      )
      writeGenerated(join(genDir, 'entry.ssr.tsx'), generateEntrySsr())
      writeGenerated(join(genDir, 'entry.browser.tsx'), generateEntryBrowser())

      // Written beside the entries, for a host to read instead of walking the
      // route tree itself. Laravel scans it a second time today; a JS host
      // would otherwise have to write a third walk of the same directories.
      writeGenerated(join(outDir, 'routes.json'), JSON.stringify(manifest, null, 2))

      return {
        // Off, not merely unused: Vite warns when publicDir sits inside outDir,
        // and assetsDir is normally a directory under the build output. An app
        // that wants static files can set its own publicDir outside it.
        publicDir: false,
        /**
         * The mode this was built in, baked into the server bundles.
         *
         * Vite substitutes `process.env.NODE_ENV` for a client build and
         * leaves it alone for the server ones, because server code runs where
         * `process.env` is real. Reasonable in general, and wrong here: React
         * picks its build from that expression when its module is first
         * evaluated, so leaving it to the runtime makes every server carry a
         * NODE_ENV it must not get wrong — and a production bundle started
         * without one renders every page perfectly and hydrates none of them.
         *
         * The build already knows which mode it is. Saying so here means the
         * answer travels with the bundle instead of with whoever starts it.
         */
        define: {
          'process.env.NODE_ENV': JSON.stringify(
            (builtNodeEnv = env.mode === 'development' ? 'development' : 'production'),
          ),
          // rscKit({ offline }): a literal false, so the bundler drops what the
          // client runtime does for a service worker from an app with none -
          // see updateStore.ts and tellWorkerServerBuild in navigate.ts.
          __RSC_OFFLINE__: JSON.stringify(offline),
          // hostUrl()'s site: the host as named, port and all, without www.
          __RSC_SITE_HOST__: JSON.stringify(siteHostOf(rootMetadataBase(appDir), hostsOption)),
          // rscKit({ subdomains }): where Link, visit() and redirect() place a path.
          // null where there are none, never []: `typeof null == "object" && null`
          // folds to false and placed() in navigate.ts goes with it, and an
          // empty array is truthy, so every app shipped the placing.
          __RSC_SUBDOMAINS__: JSON.stringify(subdomains.length > 0 ? subdomains : null),
        },
        /*
         * This package's client modules are served as source, never
         * pre-bundled.
         *
         * Vite treats an installed package as a dependency and optimizes it,
         * which binds its JSX imports to one particular optimized
         * react/jsx-runtime chunk. The moment Vite discovers another dependency
         * and re-optimizes, that chunk's hash changes and the binding breaks:
         *
         *   SyntaxError: The requested module '.../react_jsx-runtime.js?v=...'
         *   does not provide an export named 't'
         *
         * Which reads as a React or a bundler bug. What it does is take down
         * every page importing Link or Form — the shell renders, hydration
         * throws, React unmounts the document, and the page goes blank with
         * that message the only clue.
         *
         * Excluded rather than pinned, because the package already ships ESM
         * that needs no conversion. The app's own excludes are kept.
         */
        optimizeDeps: {
          exclude: [PACKAGE_NAME, ...(_config.optimizeDeps?.exclude ?? [])],
          // Every "use client" file, so the browser's dependencies are all
          // found at startup. The client entry reaches only the engine and
          // React; the app's client components arrive through payloads, page
          // by page, and a dependency first seen on the third page visited
          // re-optimised every pre-bundle under a running page - two Reacts,
          // a blank document, then Vite's own reload. See clientEntries.
          // Naming entries replaces the input, so the browser entry is named
          // too, or the engine and React would be the ones left out.
          entries: [
            ...(Array.isArray(_config.optimizeDeps?.entries)
              ? _config.optimizeDeps.entries
              : _config.optimizeDeps?.entries
                ? [_config.optimizeDeps.entries]
                : []),
            // Entries are globs: a route group's parentheses, or a bracket
            // in a dynamic segment, would otherwise read as pattern syntax
            // and match nothing - and the scanner would crawl nothing, quietly.
            ...[
              join(genDir, 'entry.browser.tsx'),
              ...engineClientEntries(),
              ...dependencyClientEntries(projectRoot),
              ...clientEntries(sourceDir),
            ].map((file) => file.replace(/[()[\]{}*?!+@]/g, '\\$&')),
          ],
          rolldownOptions: {
            ...(_config.optimizeDeps?.rolldownOptions ?? {}),
            plugins: [clientScanPlugin(), ...arrayOf(_config.optimizeDeps?.rolldownOptions?.plugins)],
          },
        },
        // Public URL for browser-facing client assets, and a BUILD concern
        // only: it says where the built files will be served from.
        //
        // Applying it in dev makes it Vite's public base, and then the dev
        // server answers pages only under that prefix — every route 404s with
        // "The server is configured with a public base URL", which reads as a
        // routing bug rather than as this line. In dev the pages are the root;
        // the assets come from the same origin either way.
        base: '/',
        // Where the generated entries live, so Vite resolves them as its own
        // source. A build concern only.
        //
        // Not during preview. `vite preview` serves what was built, and Nitro's
        // preview reads its build info from `<vite root>/node_modules/.nitro` —
        // so pointing the root at this directory sent it looking somewhere no
        // build ever writes, and every preview failed with "Cannot load nitro
        // build info. Make sure to build first." after a build that had just
        // succeeded.
        ...(env.isPreview ? {} : { root: outDir }),
        // Force single instances of React/RSC runtime — critical when the
        // package is symlinked (local dev / monorepo), else "use client"
        // components SSR against a second React copy and hooks throw.
        //
        // react-server-dom-webpack is deliberately absent: @vitejs/plugin-rsc
        // vendors its own copy, nothing here imports the specifier, and the
        // built bundles reference it zero times — deduping it was a no-op left
        // over from the hand-rolled engine.
        resolve: {
          dedupe: ['react', 'react-dom', '@vitejs/plugin-rsc'],
        },
        build: {
          emptyOutDir: true,
          // Rolldown reports, after every build, which plugin hooks took
          // the time. Here the answer is always the same: the typecheck hook
          // - tsc, run before the bundle on purpose, as `next build` does -
          // and the two resolvers that look at every import. A paragraph
          // saying so at the end of each docker build is not a finding.
          rollupOptions: { checks: { pluginTimings: false } },
        },
        // What reaches the browser: Vite's own VITE_ prefix, and only that.
        // PUBLIC_ was accepted beside it until 0.22; a read of one is now
        // refused by name (publicPrefixRefused) rather than left undefined.
        // A config that set its own prefixes keeps them; Vite merges.
        envPrefix: ['VITE_'],
        environments: {
          // Server bundles — stay under the (non-public) out dir. `bun` and
          // `bun:*` are the runtime's own modules, like `node:*`: nothing to
          // bundle, and a build under Node has nothing to resolve them to.
          // Left as imports for the runtime that has them.
          rsc: {
            build: {
              rollupOptions: {
                input: {
                  index: join(genDir, 'entry.rsc.tsx'),
                  // The commands that did not ask for register(), as an entry
                  // of their own beside the server's, so that what they share
                  // with it is split out and instrumentation.ts - reached
                  // only from the server's entry - stays in that one.
                  ...(env.command === 'build' && existsSync(join(sourceDir, 'commands'))
                    ? { [BARE_COMMANDS_ENVIRONMENT]: BARE_COMMANDS_MODULE_ID }
                    : {}),
                },
                external: serverExternals,
                // The server-references map is `id: () => import(file)` for
                // every "use server" file, and the page that passes an action
                // to <Form> imports the same file statically. Rolldown says
                // so for each one: "dynamically imported by
                // virtual:vite-rsc/server-references but also statically
                // imported by page.tsx, dynamic import will not move module
                // into another chunk". Nothing was meant to move: a server
                // bundle has no chunk to lazy-load from a browser, and the
                // map is a lookup table, not a split point. One line per
                // action in every build was a paragraph nobody could act on.
                checks: { ineffectiveDynamicImport: false },
              },
            },
            resolve: { noExternal: bundledClientPackages },
            optimizeDeps: { exclude: bundledClientPackages },
          },
          ssr: {
            build: {
              rollupOptions: {
                input: { index: join(genDir, 'entry.ssr.tsx') },
                external: serverExternals,
                // Same table, same reason.
                checks: { ineffectiveDynamicImport: false },
                output: {
                  // One copy of a dependency, however many client components
                  // reach for it.
                  //
                  // Every client component is its own entry here - the SSR
                  // side of a client reference, imported by id - and a
                  // dependency two of them share is copied into each one's
                  // chunk group. Two copies of one component are two
                  // different functions, and that is fine until something
                  // merges the module scopes: `bun build --compile` does,
                  // renames the second copy, and a partially prerendered
                  // page records its tree BY COMPONENT NAME. The shell then
                  // says <J>, the binary renders <J2>, React refuses the
                  // replay and every hole falls to the browser - a page
                  // that arrives looking finished with nothing wired up. A
                  // port found it on one page, in production, on cold
                  // loads only.
                  //
                  // Grouping node_modules into one chunk means a shared
                  // dependency exists once, so there is nothing to collide.
                  // The server does not pay for the bigger chunk the way a
                  // browser would: it reads from disk, once, at startup.
                  //
                  // `codeSplitting`, rolldown's name for what was
                  // `advancedChunks`: the old name still works and prints a
                  // deprecation warning in every build, twice - plugin-rsc
                  // builds this environment once to scan and once for real.
                  // Every rolldown a Vite 8 ships with knows the new name.
                  codeSplitting: {
                    groups: [{ name: 'vendor', test: /[\\/]node_modules[\\/]/ }],
                  },
                },
              },
            },
            resolve: { noExternal: bundledClientPackages },
            optimizeDeps: { exclude: bundledClientPackages },
          },
          // Client bundle — emitted into public/ for the web server to serve.
          client: {
            build: {
              outDir: publicAssetsDir,
              emptyOutDir: true,
              rollupOptions: {
                input: { index: join(genDir, 'entry.browser.tsx') },
                output: { chunkFileNames: clientChunkFileName },
              },
            },
          },
        },
      }
    },

    /**
     * Restart when the route tree changes shape.
     *
     * The entries and the route table are generated in `config()`, which runs
     * once. An edit to a page is picked up because Vite re-evaluates the
     * module, but a page that did not exist when the server started is not in
     * the table — the request 404s, and the file is right there on disk, which
     * is a confusing thing to be told.
     *
     * Only add and unlink: a change to an existing file needs no new table,
     * and restarting on every keystroke would throw away the module graph for
     * nothing.
     */
    // Ahead of every other plugin's configureServer, so this middleware is
    // first in the stack. Nitro's dev handler is registered by its own plugin,
    // which an app lists before this one, and it answers every request that
    // does not look like an asset itself - /manifest.webmanifest and
    // /robots.txt went to the app's router and came back 404, or 500 from a
    // page that could not render for that url, and this never saw them.
    // Swapping the plugins in the app's config is not a fix: Nitro then loads
    // .env too late for the app's first request.
    configureServer: {
      order: 'pre',
      handler(server) {
        // Where this one listens, for the message a second one prints.
        server.httpServer?.once('listening', () => {
          const url = server.resolvedUrls?.local?.[0]

          if (url && devLockDir) recordDevServerUrl(devLockDir, url.replace(/\/$/, ''))
        })

        // The rules an agent follows here say which rsc-kit wrote them. One
        // line when they are older than the rsc-kit running - never a rewrite:
        // the section is the app's to update, and git shows the change.
        agentsNotice(projectRoot)

        // The icons and share images live in app/, which nothing serves; the
        // build copies them beside the client output. There is no output while
        // developing, so the same hrefs the head tags carry are answered from
        // app/ here - and the web manifest with them - or the tab has no icon
        // and the console a 404 for a file that is right there.
        server.middlewares.use((req, res, next) => {
          const url = (req.url ?? '').split('?')[0]

          // A worker registered by a production run on this origin - `bun run
          // start` on the port the dev server uses next - outlives that run and
          // answers the dev server's documents from its cache: a stored page is
          // cache-first, so a refresh brings back yesterday's document with
          // yesterday's module hashes, and a 504 for each. The browser fetches
          // /sw.js again on every navigation to look for an update; in
          // development that fetch gets a worker whose only job is to remove
          // itself, its caches, and reload the pages it controlled.
          // robots.txt, a hand-written sitemap.xml, humans.txt: beside the root
          // layout, served at the root. The build copies them beside the client
          // output; here they are read from app/.
          if (url.startsWith('/') && rootFiles.includes(url.slice(1))) {
            res.setHeader('Content-Type', rootFileType(url.slice(1)))
            res.end(readFileSync(join(sourceDir, 'app', url.slice(1))))

            return
          }

          if (url === '/sw.js') {
            res.setHeader('Content-Type', 'text/javascript')
            res.setHeader('Cache-Control', 'no-store')
            res.end(DEV_WORKER)

            return
          }

          if (webManifestOptions && url === MANIFEST_PATH) {
            res.setHeader('Content-Type', 'application/manifest+json')
            res.end(webManifest(webManifestOptions))

            return
          }

          // Either spelling of a bracket: the tag says %5B, a hand-typed url says [.
          const asset = allAppAssets(foundAssets).find((a) => assetFile(a.href) === assetFile(url))
          const file = asset ? join(sourceDir, 'app', asset.file) : null

          if (!asset || !file || !existsSync(file)) return next()

          res.setHeader('Content-Type', typeOf(asset.file))
          createReadStream(file).pipe(res)
        })

        // rpc() has to reach the backend while the dev server is serving.
        //
        // A built deployment installs this itself: the server running
        // createRscHandler passes `hostCalls`. Nothing does that here, and with
        // no host installed every rpc() is refused — so a page whose data comes
        // from the backend renders its shell and then blanks, which reads as a
        // hydration bug rather than a missing wire.
        server.httpServer?.once('listening', async () => {
          const env = server.environments?.rsc as
            | {
                runner?: { import(id: string): Promise<Record<string, unknown>> }
              }
            | undefined

          if (!env?.runner) return

          // The app's own .env, unprefixed. A Laravel app already has both of
          // these, which is what makes this need no configuring: APP_URL is the
          // backend and RSC_HOST_CALL_SECRET is the secret it checks.
          const fromEnv = loadEnv(server.config.mode, projectRoot, '')
          const backend = backendFromEnv(fromEnv, hostCallOptions)

          if (!backend) return

          const { endpoint, secret } = backend

          try {
            const entry = await env.runner.import(join(genDir, 'entry.rsc.tsx'))
            const install = entry.installHostFn as ((fn: unknown) => void) | undefined

            install?.(
              httpHostCalls({
                endpoint,
                secret,
                headers: backendHeaders(fromEnv.RSC_BACKEND_HEADERS),
              }),
            )
          } catch (error) {
            // Reported rather than thrown: the dev server is still useful for
            // every page that needs no data, and a failure here would otherwise
            // look like the server refusing to start.
            server.config.logger.warn(
              `[rsc-kit] could not wire host calls to ${endpoint}: ` +
                (error instanceof Error ? error.message : String(error)),
            )
          }
        })

        // Written once the server is listening, because only then is the port
        // known. Removed on shutdown so a backend can tell a dev server that is
        // gone from one that is merely slow to answer.
        if (hotFile) {
          let written: string | null = null

          // Only the url this server wrote: a file naming another server is
          // that server's, and deleting it tells the backend the renderer is
          // gone while it runs.
          const remove = () => {
            try {
              if (written !== null && readFileSync(hotFile, 'utf-8') === written) rmSync(hotFile)
            } catch {}
          }

          server.httpServer?.once('listening', () => {
            // The url Vite resolved, not one built from the port. A dev server
            // whose port is already taken on IPv4 binds IPv6 only and keeps the
            // number — so http://127.0.0.1:<port> is a reachable-looking address
            // that nothing answers, and the backend reports the renderer as down
            // while it is plainly running.
            const resolved = server.resolvedUrls?.local?.[0]
            const address = server.httpServer?.address()

            const url =
              resolved ??
              (typeof address === 'object' && address
                ? `http://${address.family === 'IPv6' ? `[${address.address}]` : address.address}:${address.port}`
                : null)

            if (!url) return

            mkdirSync(dirname(hotFile), { recursive: true })
            written = url.replace(/\/$/, '')
            writeFileSync(hotFile, written)
          })

          for (const signal of ['SIGINT', 'SIGTERM', 'exit'] as const) {
            process.once(signal, remove)
          }

          server.httpServer?.once('close', remove)
        }

        const shapes = new Set(ROUTE_FILES.map((name) => name))

        const affectsRouting = (file: string): boolean => {
          if (!file.startsWith(sourceDir)) return false

          const base = file.split('/').pop() ?? ''
          const stem = base.replace(/\.(tsx|jsx|ts|js)$/, '')

          return (base !== stem && shapes.has(stem)) || SECTION_FILE.test(base) || SHARE_IMAGE_FILE.test(base)
        }

        const restart = (file: string) => {
          if (!affectsRouting(file)) return

          server.config.logger.info(`[rsc-kit] route tree changed (${file.slice(sourceDir.length + 1)}) — restarting`)
          restartOnce(server)
        }

        // Watched explicitly: the Vite root is the *out* directory, so the app's
        // source tree is outside it and nothing would report a file appearing.
        server.watcher.add(sourceDir)

        server.watcher.on('add', restart)
        server.watcher.on('unlink', restart)

        // An undeclared action, said as the dev server starts and each time a
        // "use server" file is saved - not first when the build fails or the
        // action answers 404. Read off the loaded exports, through the rsc
        // environment, because the standing is a mark on the function.
        const said = new Map<string, string>()
        const checkActions = async (files: string[]): Promise<void> => {
          const env = server.environments?.rsc as
            { runner?: { import(id: string): Promise<Record<string, unknown>> } } | undefined

          if (!env?.runner || files.length === 0) return

          const { actionStanding } = await import('./action.js')

          for (const file of files) {
            let module: Record<string, unknown>

            try {
              module = await env.runner.import(file)
            } catch {
              // Mid-edit and not loading: the page that imports it says why.
              continue
            }

            const undeclared = Object.entries(module)
              .filter(([, value]) => typeof value === 'function' && actionStanding(value) === 'undeclared')
              .map(([name]) => name)
              .sort()
              .join(', ')

            if (undeclared === (said.get(file) ?? '')) continue

            said.set(file, undeclared)

            if (undeclared === '') continue

            server.config.logger.warn(
              `[rsc-kit] ${relative(projectRoot, file)}: ${undeclared} ` +
                (undeclared.includes(',') ? 'are not declared actions' : 'is not declared an action') +
                '. Every export of a "use server" module is a public endpoint: build it from an action client ' +
                'with a check (.use), or .public() if anyone may call it, or stop exporting it. The build fails on it, ' +
                'and it answers 404 until then.',
            )
          }
        }

        server.httpServer?.once('listening', () => {
          void checkActions(serverModules(sourceDir)).catch(() => {})
        })

        server.watcher.on('change', (file) => {
          if (!file.startsWith(sourceDir) || file.includes(`${sep}node_modules${sep}`)) return

          let source: string

          try {
            source = readFileSync(file, 'utf-8')
          } catch {
            return
          }

          if (!opensUseServer(source)) return

          // After Vite has invalidated the module, so the runner loads the edit.
          setTimeout(() => void checkActions([file]).catch(() => {}), 50)
        })

        // A page or route.ts whose declared name changed. A file mid-edit that
        // does not parse, or names nothing readable, waits for the next save:
        // the restart that reads it would only fail on it.
        server.watcher.on('change', (file) => {
          if (!declaredRouteNames.has(file)) return

          let now: string | null

          try {
            now = routeNameOf(file).routeName ?? null
          } catch {
            return
          }

          if (now === declaredRouteNames.get(file)) return

          server.config.logger.info(
            `[rsc-kit] ${relative(sourceDir, file)} is named ${now === null ? 'by its path' : `'${now}'`} now — restarting`,
          )
          restartOnce(server)
        })

        // The host actions are read once, in config(), from the file the
        // backend writes; the "use server" stubs are generated from it. A
        // backend that writes a new action - `make:rsc-action` under a running
        // dev server - rewrites the file, and until the server started again
        // the stub was not there to import. Any event: the file appears on a
        // first action, changes on the next, and goes when the last is removed.
        const hostActionsPath = join(projectRoot, HOST_FILE)
        // What this server was started from, rather than what was last read:
        // the watch below reads the file itself, before this hears of it.
        let servedManifest = hostFileText
        const hostActionsChanged = (file: string) => {
          if (file !== hostActionsPath) return

          const now = hostFileOnDisk()

          if (now === servedManifest) return

          const moved = withoutSources(now) === withoutSources(servedManifest)

          servedManifest = now

          // Only where the functions are: nothing the server renders with.
          if (moved) {
            loadHostManifest(options)
            writeHostGlobalTypes()

            return
          }

          server.config.logger.info(`[rsc-kit] ${relative(projectRoot, file)} changed — restarting`)
          restartOnce(server)
        }

        server.watcher.add(hostActionsPath)

        // The backend's own source, when the app says where it is: a function
        // added in Go or PHP is typed in the editor a moment after it is saved,
        // rather than at the next start. Its rewritten manifest restarts the
        // server through the handler above.
        const backendDirs = (options.hostManifest?.watch ?? []).map((dir) => resolve(projectRoot, dir))

        if (backendDirs.length > 0) {
          let timer: ReturnType<typeof setTimeout> | undefined

          const backendChanged = (file: string) => {
            if (!backendDirs.some((dir) => file === dir || file.startsWith(dir + '/'))) return

            clearTimeout(timer)
            timer = setTimeout(() => runHostManifest(options, false, true), 300)
          }

          for (const dir of backendDirs) server.watcher.add(dir)

          server.watcher.on('add', backendChanged)
          server.watcher.on('change', backendChanged)
          server.watcher.on('unlink', backendChanged)
        }
        server.watcher.on('add', hostActionsChanged)
        server.watcher.on('change', hostActionsChanged)
        server.watcher.on('unlink', hostActionsChanged)
      },
    },

    /**
     * Freeze what can be frozen, once every bundle exists.
     *
     * `buildApp` runs after all three environments are built, which is the
     * first moment the rsc bundle can be imported — prerendering is the app
     * rendering itself, so it needs the thing the build just produced. This
     * plugin is ordered after @vitejs/plugin-rsc's, so its own buildApp has
     * already run and the bundles are on disk.
     *
     * Automatic because the alternative is a second command to remember, and
     * forgetting it costs the whole difference silently: every page still
     * works, each one just renders again for every visitor.
     *
     * Skipped in watch mode. A rebuild on every keystroke that also re-renders
     * every route is not a feedback loop anyone wants.
     */
    async buildApp(builder) {
      if (isWatch) return

      // Say what the build did, even when it stored nothing.
      //
      // Turning prerendering off used to print no classification at all — no
      // marks, no legend, no counts — so a build that stored nothing looked
      // exactly like a build that had not got to that step. Every route renders
      // per visitor now, which is a thing worth being told rather than left to
      // infer from an absence.
      // Asked of the build rather than assumed from `outDir`. The two layouts
      // differ — <outDir>/dist/rsc on its own, node_modules/.nitro/… under
      // Nitro — and hard-coding the first is what silently skipped the second.
      // Both environments emit `index.js`, so this is one path, not a branch.
      const rscOut = builder?.environments?.rsc?.config?.build?.outDir ?? join(outDir, 'dist/rsc')
      const bundle = resolveRscBundle(rscOut)

      if (!prerenderAfterBuild) {
        reportAllDynamic()

        // The actions are checked all the same: storing nothing is not a
        // reason to ship one nobody declared. A bundle that cannot be loaded
        // here - a Worker's, importing what only the platform has - is checked
        // as it serves instead, where an undeclared action is answered as
        // unknown; said, so the check is not taken to have run.
        const known = builder ? knownActionsOf(builder.config, projectRoot) : []
        let audited: AuditedAction[] | null = null

        if (bundle && known.length > 0) {
          try {
            audited = await auditActions(await import(pathToFileURL(bundle).href), known)
          } catch (error) {
            console.warn(
              `\n  \u26a0  The actions could not be checked here (${(error as Error).message}). ` +
                'An undeclared one is answered as unknown when it is called.',
            )
          }
        }

        const undeclared = audited && bundle ? reportActions(audited, bundle) : null

        if (undeclared) throw undeclared

        return
      }

      // Where the frozen pages go, which is not the same question.
      //
      // On its own the plugin owns the output and server.ts reads <outDir>/static
      // from the repository. Under Nitro the deployment is `.output/` and
      // nothing outside it is copied to the server — so pages written anywhere
      // else exist on the build machine and nowhere after that. They go beside
      // the server bundle instead, and buildApp runs before Nitro assembles, so
      // they are in place by the time it does.
      //
      // Beside the server Nitro writes, wherever the preset puts it: a
      // function directory on Vercel and Netlify is what the platform
      // deploys, and a path next to it is left on the build machine - every
      // page then rendered live, with nothing to say so.
      const clientOut = builder?.environments?.client?.config?.build?.outDir
      const staticDir = nitroOutput
        ? join(nitroOutput.serverDir, NITRO_STATIC_DIR)
        : clientOut
          ? join(dirname(clientOut), 'server', NITRO_STATIC_DIR)
          : join(outDir, NITRO_STATIC_DIR)
      // Where a deploy reads what the build produced: Nitro's output
      // directory, as for files.json.
      const manifestDir = nitroOutput
        ? deployManifestDir(projectRoot, nitroOutput)
        : clientOut
          ? dirname(clientOut)
          : outDir

      const {
        frozen,
        results,
        shells,
        routes,
        pathKey: pathKeyOf,
        build: clientBuild,
      } = await prerenderAfterBundles(
        bundle,
        staticDir,
        clientOut ?? publicAssetsDir,
        builder ? knownActionsOf(builder.config, projectRoot) : [],
      )

      // The edge contract's static pages, each given a payload it boots from
      // without the app - before the build id, which hashes the documents
      // this changes, and before the pages are packed into a module or the
      // assets. A server build only: an export has no edge in front of an app.
      const listed =
        output !== 'export' && clientOut
          ? edgeStatic(results, routes, shells.shells, subdomains)
          : { static: [], left: [] }
      const keyOf = new Map(results.map((r) => [contractPath(r.url), pathKeyOf(r.url)]))
      const statics = clientOut
        ? storedPayloadAssets(
            staticDir,
            clientOut,
            listed.static.map((path) => ({ path, key: keyOf.get(path)! })).filter((page) => page.key),
          )
        : []

      const build = clientBuild ? edgeBuildId(clientBuild, staticDir) : undefined
      // No shells under a policy: the holes an edge resumes into one are
      // React's inline scripts, written per request, which only a nonce can
      // allow - and an edge sends the policy with its copy. Those pages are
      // answered by the app, shell and all, with the nonce it writes.
      const marker = build
        ? edgeMarker(
            build,
            contentSecurityPolicy ? [] : shells.shells,
            statics,
            contentSecurityPolicy ? shells.shells : undefined,
          )
        : null

      // Beside the pages too, so the host finds the build and the static
      // list wherever it reads the pages from.
      if (marker && output !== 'export' && existsSync(staticDir)) {
        writeFileSync(join(staticDir, EDGE.storedMarker), JSON.stringify(marker))
      }

      // The same pages once more, as a module. A Worker has no filesystem, and
      // until this existed every Cloudflare deploy rendered its "static" pages
      // live, silently - the reader found no directory and fell through. The
      // module is uploaded as a sibling of the bundle and imported at runtime
      // when the directory is not there. Only under Nitro, whose presets are
      // the ones without a disk; on its own the plugin serves from outDir.
      // Not on Workers, where the pages ride the static assets instead - an
      // inline module counts against the script's size limit, and a port's
      // 571 stored pages were 69 MB of one. See the Nitro module's compiled
      // hook.
      if (clientOut && !nitroPreset?.startsWith('cloudflare')) {
        const { inlineModuleName, inlineModuleSource, compileEntrySource } = await import('./files.js')
        const stored = existsSync(staticDir)

        if (stored) {
          writeFileSync(
            join(dirname(staticDir), inlineModuleName(NITRO_STATIC_DIR)),
            await inlineModuleSource(staticDir),
          )
        }

        // And the entry a binary is compiled from, so the pages above end up
        // inside it rather than rendered live: bun build --compile
        // .output/server/compile.mjs. The scaffold's script names it.
        // Written when nothing was stored too: an app whose every page
        // renders per visitor still compiles to a binary, and until this it
        // found no entry and failed with ModuleNotFound.
        writeFileSync(
          join(dirname(staticDir), 'compile.mjs'),
          buildCommands().length > 0
            ? compileEntryWithCommands(stored ? NITRO_STATIC_DIR : null, commandEntryOptions())
            : compileEntrySource(stored ? NITRO_STATIC_DIR : null),
        )
      }

      // Manifest first. The service worker precaches whatever it finds in this
      // directory, so writing it afterwards leaves it out of the list — and an
      // installed app whose manifest is the one file that needs the network is
      // the wrong way round.
      copyAppAssets(clientOut ?? publicAssetsDir)
      if (webManifestOptions) writeWebManifest(clientOut ?? publicAssetsDir, webManifestOptions)
      if (offline) {
        writeServiceWorker(clientOut ?? publicAssetsDir, frozen, offlineFallback(frozen, results), staticDir)
      } else {
        retireServiceWorker(clientOut ?? publicAssetsDir)
      }

      // Last, once the client output is complete: the icons, the share
      // image, the web manifest and the service worker are written above,
      // after the prerender, and an export taken any earlier left them out.
      if (output === 'export') await exportAfterPrerender(results, staticDir, clientOut ?? publicAssetsDir)

      if (shells.left.length || listed.left.length) {
        log(`edge: not listed in edge.json, so served by the origin: ${[...shells.left, ...listed.left].join('; ')}`)
      }

      const guarded = output !== 'export' && clientOut ? edgeGuarded(results, routes) : []

      if (guarded.length) {
        const none = marker && !marker.shells.length && !marker.static.length

        log(
          `edge: ${none ? 'edge.json lists no page: every one is under middleware' : 'left out of edge.json, under middleware'}, which runs per request: ${guarded.join(', ')}`,
        )
      }

      if (output !== 'export' && compileRebuilds(projectRoot)) {
        log(
          'compile runs vite build again, so a deploy that builds and then compiles builds twice. ' +
            'Move the bun build --compile part into a compile:binary script, which the marker then names, and have compile run vite build && bun run compile:binary.',
        )
      }

      // What this build produced, where a deploy can read it without parsing
      // vite.config.ts - which can turn export on through RSC_OUTPUT, or
      // compute it - or knowing where rsc-kit keeps things inside .output.
      // Written by the code that decided, so it cannot disagree with it.
      if (clientOut) {
        mkdirSync(manifestDir, { recursive: true })
        writeFileSync(
          join(manifestDir, 'rsc-kit.json'),
          JSON.stringify(
            output === 'export'
              ? { version: PACKAGE_VERSION, output: 'export', dir: relative(projectRoot, exportPath) }
              : {
                  version: PACKAGE_VERSION,
                  output: 'server',
                  ...compileStep(projectRoot),
                  ...(buildCommands().length ? { commands: buildCommands().map((c) => c.name) } : {}),
                  // The prefixes a proxy in front sends straight to the
                  // backend: a path equal to one or under it. [] when none.
                  backendPaths: backendPrefixes(backendPaths),
                },
            null,
            2,
          ) + '\n',
        )

        // The edge contract's marker: the pages an edge may answer from a
        // cached shell or whole, and the build both endpoints will say they
        // belong to. Written by every server build, with empty lists when
        // there are none, so a platform can tell "none" from "an rsc-kit too
        // old to say". Not by an export, which has no origin to answer for it.
        const markerFile = join(manifestDir, 'edge.json')

        // v1's marker, from a build before this one: an edge reading it
        // would ask for endpoints that are no longer here.
        rmSync(join(manifestDir, 'ppr.json'), { force: true })

        if (output !== 'export' && marker) {
          writeFileSync(markerFile, JSON.stringify(marker, null, 2) + '\n')
        } else {
          // One left by an earlier server build would promise an origin that
          // is not there.
          rmSync(markerFile, { force: true })
        }
      }
    },

    configResolved(config: ResolvedConfig) {
      devServer = config.command === 'serve'
      // A build that is not a production build cannot work here, and the
      // way it fails is opaque: plugin-react emits the development JSX
      // runtime (jsxDEV), the server bundles resolve React's production
      // build, and every route fails to render with React's "message
      // omitted in production builds". The usual cause is NODE_ENV=development
      // in a .env file, which Vite honours - a line the scaffold itself once
      // wrote. Named, with the file and line, before any of that happens.
      //
      // Refused rather than overridden, because a plugin cannot override it:
      // Vite notes whether NODE_ENV was set before it loads the config file
      // and applies the .env value after the config hooks have run, so an
      // assignment here is overwritten - and patching the resolved config
      // afterwards leaves the client bundle's process.env.NODE_ENV and
      // import.meta.env.DEV already decided, which is a production server
      // serving a development client.
      if (config.command === 'build' && !config.isProduction) {
        throw new Error(refuseDevelopmentBuild(config))
      }

      if (config.command === 'build') {
        const noNitro = missingNitroMessage(config.plugins)

        if (noNitro) throw new Error(noNitro)
      }

      // Warned rather than refused: the stylesheet may be fine in a way this
      // cannot read. See tailwindSource.ts.
      if (config.plugins.some((plugin) => plugin.name?.startsWith('@tailwindcss/vite'))) {
        for (const warning of tailwindSourceWarnings(sourceDir, appDir, projectRoot)) config.logger.warn(warning)
      }

      // Named before anything is bundled, in development and in a build: a
      // PUBLIC_ variable is one the app expects in the browser, and it would
      // arrive there as undefined. See publicVariablesSet.
      const publicSet = publicVariablesSet(config.mode, config.envDir)

      if (publicSet.length > 0) throw new Error(refusePublicVariables(publicSet))

      isWatch = config.build?.watch != null
      resolvedConfig = config

      // Keep Nitro's hot-update handler out of the rsc environment.
      //
      // For every environment that is not the browser's, Nitro treats a
      // changed module the browser does not also have as "the server changed,
      // reload the page": it sends full-reload and returns an EMPTY module list.
      // A returned list replaces the modules every later hook sees — so
      // plugin-rsc's handler, which is the one that knows a server component
      // can be refetched in place, gets zero modules, returns early, and never
      // sends rsc:update.
      //
      // That was a crude reload on a plain app and no reload at all on one
      // with Tailwind, whose own hook runs earlier still and rewrites the
      // change as a CSS update — so Nitro saw nothing server-only either, and
      // an edit to a page did nothing in the browser.
      //
      // The rsc environment's reload story is plugin-rsc's, not Nitro's.
      // Nitro's hook is left alone for every other environment.
      type HotHook = (this: { environment?: { name?: string } }, ctx: unknown) => unknown
      const nitroMain = config.plugins.find((p) => p.name === 'nitro:main') as { hotUpdate?: HotHook } | undefined

      if (nitroMain?.hotUpdate) {
        const original = nitroMain.hotUpdate

        nitroMain.hotUpdate = function (this, ctx) {
          if (this.environment?.name === 'rsc') return

          return original.call(this, ctx)
        } as HotHook
      }
      // rsc() splits the module graph into client and server; a JSX transform
      // placed ahead of it sees the wrong graph and fails in ways that are hard
      // to trace back here. Cheaper to refuse than to let it through.
      const names = config.plugins.map((p) => p.name)
      const rscAt = names.findIndex((n) => n === 'rsc' || n.startsWith('rsc:'))
      const jsxAt = names.findIndex((n) => JSX_PLUGIN_PATTERN.test(n))

      if (rscAt !== -1 && jsxAt !== -1 && jsxAt < rscAt) {
        throw new Error(
          `[rsc-kit] Plugin "${names[jsxAt]}" is resolved ahead of rsc(), so it would ` +
            'transform JSX before the client/server split.\n' +
            'Put rscKit() first in your plugins array. If it already is, that plugin ' +
            "sets enforce: 'pre' and needs to be moved after rsc() explicitly.",
        )
      }
    },
  }

  // rsc() ships as several plugins, and it has to lead. A promise is a legal
  // member of a Vite plugins array and is flattened in place, so this keeps
  // rscKit() one entry in the app's config while still resolving the
  // plugin at call time — see appPluginRsc for why that matters.
  // With Nitro, the server handler is Nitro's — it takes the rsc entry's
  // default export and builds the server around it. Leaving plugin-rsc's own
  // handler in place means two things claiming the same role.
  return [
    appPluginRsc({
      serverHandler: false,
      // One chunk per client component, rather than one for the whole app.
      //
      // plugin-rsc already loads a client reference with `await import()`, so
      // the browser only fetches what a page actually renders — but its default
      // groups every reference by the SERVER chunk that proxies it, and this
      // package builds the server as a single chunk. So every client component
      // in an app landed in one group, and a page with a button pulled in the
      // editor, the chart and the map that live on other routes.
      //
      // Grouping by the component's own module restores the split the dynamic
      // import was there to make use of.
      clientChunks: (meta) => meta.normalizedId,
      ...actionEncryptionKey(),
    }),
    publicPrefixRefused(),
    sectionNameRefused(),
    barrelImportsPlugin(),
    ssrModulesPlugin(),
    serverRendererInRsc(),
    metadataRoutesPlugin(),
    openApiPlugin(),
    formSchemasPlugin(),
    commandsPlugin(),
    extendableClientReferences(),
    stableComponentNames(),
    typecheckPlugin(),
    clientImportsAudit(),
    actionRoutesPlugin(),
    serverOnlyInTheBrowser(),
    routesPlugin,
    startedBeforeAnythingRenders(),
  ]
}

/**
 * @vitejs/plugin-rsc, resolved from the app rather than from here.
 *
 * `isRunnableDevEnvironment` is an instanceof check that plugin-rsc runs
 * against its own copy of Vite. Two copies — this package's and the app's —
 * make a perfectly runnable environment report false, and the message names
 * the environment rather than the duplication.
 *
 * That is not a hypothetical layout. It is what installing this package from a
 * directory produces, because the checkout carries its own devDependencies:
 * the app runs its Vite, this file imports that Vite's plugin, and the two
 * never recognise each other. A build never reaches the check, so everything
 * works right up until dev mode.
 *
 * Resolving from the project root gets the app's copy, whose own `vite` import
 * then resolves to the app's Vite as well — one pair, and the check passes.
 */
/**
 * Where the key that encrypts bound action arguments comes from.
 *
 * A server action can close over server-side values, and React sends those to
 * the browser encrypted so the page cannot read them. The process that decrypts
 * them on the way back has to hold the same key.
 *
 * By default plugin-rsc generates one per build and bakes it in. Every instance
 * of one build therefore agrees, and the only exposure is a deploy: a browser
 * holding a page from the old build calls an action on the new one, and the
 * key has changed underneath it. The call fails with nothing useful in it.
 *
 * Setting RSC_ACTION_ENCRYPTION_KEY makes the key outlive the build and closes
 * that window. It is read at RUNTIME, not baked in, so the same artifact can be
 * deployed anywhere — but it must then be set everywhere the app runs, and set
 * to the same value. Half-configured is worse than unconfigured: instances
 * would disagree, and the failure looks like an intermittently broken action.
 *
 * Unset, the build-time key is used and nothing changes. That is the default
 * because it is the one that cannot be got half right.
 */
function actionEncryptionKey(): { defineEncryptionKey?: string } {
  if (!process.env.RSC_ACTION_ENCRYPTION_KEY) return {}

  // An expression, not a value: plugin-rsc substitutes this source text where
  // the key is read, so what ships is the lookup rather than the secret. A
  // literal here would put the key in the bundle, which is the thing being
  // avoided.
  return { defineEncryptionKey: 'process.env.RSC_ACTION_ENCRYPTION_KEY' }
}

async function appPluginRsc(options: Parameters<typeof rsc>[0] = {}): Promise<PluginOption[]> {
  try {
    // Resolved against a file *in* the root, since a directory specifier
    // resolves relative to its parent.
    const fromApp = createRequire(join(projectRoot, 'package.json'))
    const entry = fromApp.resolve('@vitejs/plugin-rsc')
    const mod = (await import(pathToFileURL(entry).href)) as {
      default: typeof rsc
    }

    return (mod.default ?? rsc)(options)
  } catch {
    // The app does not have its own; one copy, and the bundled import is it.
    return rsc(options)
  }
}
