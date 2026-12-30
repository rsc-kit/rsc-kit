#!/usr/bin/env node
// create-rsc-kit — scaffold an app that builds and runs before it is edited.
//
// The point is not saving typing. It is that the combination of choices has
// several things in it that are invisible when wrong: NODE_ENV on the build,
// @source for Tailwind, the ambient declaration for the generated engine
// bundle. Each of those fails by producing a page that looks nearly right.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename as pathBasename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { runTool } from './tool.js'
import { insideRepository } from './git.js'
import { argv, exit, stdout } from 'node:process'

import {
  DEFAULT_COMPILER,
  HELP,
  HOSTS,
  publishedCore,
  assertInsideCwd,
  assertUsableName,
  defaultCore,
  parseArgs,
  type Options,
  VALIDATIONS,
  DATABASES,
  assertDataOptions,
} from './options.js'
import { Prompter, bold, cyan, dim } from './prompt.js'
import { checkForNewer, notifyIfStale, selfVersion } from './stale.js'
import { agentsOptions, agentsSection } from './agents.js'
import * as t from './templates.js'
import * as d from './database.js'
import { setUpShadcn } from './shadcn.js'
import { createFromKit, resolveKit } from './kit.js'
import { STARTER_ICONS } from './icons.js'
import { apiFiles, apiFlags } from './api.js'
import { ADMIN_EMAIL, pressFiles, pressFlags } from './press.js'

// Same treatment as a refusal from write(): a bad flag is a decision this tool
// made, and it happens before the try/catch below because the flags are what
// everything else is built from.
const flags = (() => {
  try {
    return pressFlags(apiFlags(parseArgs(argv.slice(2))))
  } catch (error) {
    stdout.write(`\n${bold('Cannot scaffold here.')}\n  ${(error as Error).message}\n\n`)
    exit(1)
  }
})()

if (flags.help) {
  stdout.write(HELP)
  exit(0)
}

// `--init` is `rsc-kit init`: the project here, added to. It was parsed,
// listed in the help and then not read - a new my-app was scaffolded beside
// the project it was run in.
//
// In an empty directory init is this scaffolder, pointed at `.`, so that
// case stays here rather than going there and back.
if (flags.init) {
  const { isFreshDirectory, runInit } = await import('./init.js')
  const here = process.cwd()

  if (existsSync(join(here, 'package.json')) || !isFreshDirectory(here)) {
    await runInit(argv.slice(2).filter((arg) => arg !== '--init'))
    exit(0)
  }

  flags.dir ??= '.'
}

// A starter kit is downloaded, not generated: none of the questions below
// apply to it, so it is handled before any is asked.
if (flags.kit !== undefined) {
  try {
    const kit = resolveKit(flags.kit)
    const dir = resolve(flags.dir ?? 'my-app')
    const name = basename(dir)

    assertUsableName(name)
    assertInsideCwd(dir, process.cwd())

    const next = await createFromKit({
      dir,
      name,
      kit,
      install: flags.install ?? true,
      git: flags.git ?? true,
      invokedByBun: Boolean(process.versions.bun) || (process.env.npm_config_user_agent ?? '').startsWith('bun'),
      log: (line) => stdout.write(`\n${dim(line)}\n`),
    })

    stdout.write(
      `\n${bold('Done.')} Next:\n\n  ${cyan('cd ' + (flags.dir ?? 'my-app'))}\n${next.map((c) => `  ${cyan(c)}\n`).join('')}\n`,
    )
  } catch (error) {
    stdout.write(`\n${bold('Cannot create the kit here.')}\n  ${(error as Error).message}\n\n`)
    exit(1)
  }

  exit(0)
}

const unattended = flags.yes === true || flags.host !== undefined

// Resolved once: it walks up from this file looking for the sibling package.
const core = flags.core ?? defaultCore(dirname(fileURLToPath(import.meta.url)))

// Started before the first question and never awaited here — see notifyIfStale.
const staleCheck = checkForNewer('create-rsc-kit', selfVersion(import.meta.url))

const options = await collect()

// shadcn's components are styled with Tailwind; without it they render bare.
if (options.shadcn && !options.tailwind) {
  stdout.write(`\n${bold('Cannot scaffold here.')}\n  --shadcn needs Tailwind; drop --no-tailwind.\n\n`)
  exit(1)
}

try {
  write(options)
} catch (error) {
  // A refusal is a message, not a crash dump. Everything thrown from write()
  // is a decision this tool made deliberately — an unusable name, a directory
  // outside where it was run — and a stack trace buries the sentence that
  // says which.
  stdout.write(`\n${bold('Cannot scaffold here.')}\n  ${(error as Error).message}\n\n`)
  exit(1)
}

// Not inside a repository that already exists. A new app scaffolded into a
// monorepo's apps/ got a repository of its own, nested and empty, and the
// monorepo then refused to add the directory - git reads a nested .git as a
// submodule with nothing in it. The new files belong to the repository that
// is there.
if (options.git) {
  if (insideRepository(options.dir)) {
    stdout.write(`\n${dim('Inside a git repository already; not creating another.')}\n`)
  } else {
    run('git', ['init', '--quiet'], options.dir)
  }
}

let installed = false
let migrated = false
// The panel's first admin, made up here and shown once: nothing is written down.
let password: string | undefined

if (options.install) {
  stdout.write(`\n${dim('Installing dependencies…')}\n`)

  const pm = options.host === 'node' ? 'npm' : 'bun'
  const ok = run(pm, ['install'], options.dir)

  installed = ok

  if (!ok) {
    // Said to whatever ran this as well as to whoever reads it: a script
    // that scaffolds and then builds went on to build an app with no modules.
    process.exitCode = 1

    stdout.write(
      `\n${bold('Dependencies did not install.')} The files are written; run the install yourself.\n` +
        (options.core === publishedCore()
          ? dim('  @rsc-kit/core may not be published yet — pass --core=file:<path> to use a local checkout.\n')
          : ''),
    )
  }
}

// The first migration, written by the drizzle-kit the app has just installed,
// from the schema it has just been given: a copy kept here would be one more
// thing to fall behind both.
if (installed && d.hasDatabase(options)) {
  migrated = run(options.host === 'node' ? 'npm' : 'bun', ['run', 'db:generate'], options.dir)
}

if (migrated && options.press) {
  const made = randomBytes(9).toString('base64url')
  const seeded = run(options.host === 'node' ? 'npm' : 'bun', ['run', 'db:seed'], options.dir, {
    ADMIN_EMAIL,
    ADMIN_PASSWORD: made,
  })

  if (seeded) password = made
}

if (options.shadcn)
  setUpShadcn({
    dir: options.dir,
    host: options.host,
    unattended,
    installed,
    stylesheet: `${options.sourceDir}/app/styles.css`,
  })

report(options)

await notifyIfStale(staleCheck, 'bun create rsc-kit@latest')

// ── ─────────────────────────────────────────────────────────────────────────

/** Declared, not assigned: collect() runs at module top level, above this. */
function basename(path: string): string {
  return pathBasename(path) || 'app'
}

async function collect(): Promise<Options> {
  if (unattended) {
    const dir = flags.dir ?? 'my-app'

    return {
      dir: resolve(dir),
      name: basename(resolve(dir)),
      host: flags.host ?? 'bun',
      compiler: flags.compiler ?? 'none',
      tailwind: flags.tailwind ?? true,
      lint: flags.lint ?? true,
      validation: flags.validation ?? 'zod',
      env: flags.env ?? (flags.validation ?? 'zod') !== 'none',
      pwa: flags.pwa ?? false,
      csp: flags.csp ?? true,
      shadcn: flags.shadcn ?? false,
      db: flags.db ?? 'none',
      auth: flags.auth ?? false,
      api: flags.api ?? false,
      mcp: flags.mcp ?? false,
      press: flags.press ?? false,
      tenants: flags.tenants ?? false,
      sourceDir: flags.sourceDir ?? 'src',
      install: flags.install ?? true,
      git: flags.git ?? true,
      core,
    }
  }

  // Nothing is attached to answer. readline would simply never resolve, and a
  // scaffolder that hangs with no output is indistinguishable from a slow one.
  if (!process.stdin.isTTY) {
    stdout.write(
      `\n${bold('No terminal to ask questions on.')}\n` +
        dim('  Pass the answers as flags instead, e.g.\n') +
        `  ${cyan('create-rsc-kit my-app --host=bun --compiler=none --no-tailwind')}\n` +
        HELP,
    )
    exit(1)
  }

  stdout.write(`\n${bold('Create an RSC app')} ${dim(`v${selfVersion(import.meta.url)}`)}\n\n`)

  const p = new Prompter()

  try {
    const dir = flags.dir ?? (await p.text('Directory', 'my-app'))
    const host = await p.select('Where will it run', HOSTS)
    // Yes/no, not which: see DEFAULT_COMPILER.
    const compiler = flags.compiler ?? ((await p.confirm('React Compiler', true)) ? DEFAULT_COMPILER : 'none')
    const tailwind = flags.tailwind ?? (await p.confirm('Tailwind CSS', true))
    // Only with Tailwind: shadcn's components are styled with it.
    const shadcn = tailwind ? (flags.shadcn ?? (await p.confirm('shadcn/ui', false))) : false
    const lint = flags.lint ?? (await p.confirm('oxlint', true))
    const validation = flags.validation ?? (await p.select('Validation library', VALIDATIONS))
    // Only worth asking once there is a library to validate with.
    const env =
      validation === 'none'
        ? false
        : (flags.env ?? (await p.confirm('Typed environment variables (@t3-oss/env-core)', true)))
    // Neither on Workers, where a database is a binding; a flag for one there
    // is refused below. `--auth` alone still has to say which database.
    const asksData = host !== 'worker'
    const db =
      flags.db ??
      (asksData
        ? await p.select('Database', flags.auth ? DATABASES.filter((d) => d.value !== 'none') : DATABASES)
        : 'none')
    const auth = flags.auth ?? (asksData && db !== 'none' ? await p.confirm('Sign-in with Better Auth', true) : false)
    // No by default: it opens the api to more callers, and who they are is the app's to say.
    const mcp = flags.api
      ? (flags.mcp ?? (await p.confirm('Let AI apps use this api - MCP tools at /mcp', false)))
      : false
    // No by default: a service worker outlives the code that installed it.
    const pwa = flags.pwa ?? (await p.confirm('Installable app - works offline, adds to the home screen', false))
    // Yes by default: a new app has no inline code the policy would refuse.
    const csp = flags.csp ?? (await p.confirm('Content Security Policy - refuses scripts the app did not write', true))

    return {
      dir: resolve(dir),
      name: basename(resolve(dir)),
      host,
      compiler,
      tailwind,
      lint,
      validation,
      env,
      pwa,
      csp,
      shadcn,
      db,
      auth,
      api: flags.api ?? false,
      mcp,
      sourceDir: flags.sourceDir ?? 'src',
      install: flags.install ?? (await p.confirm('Install dependencies now', true)),
      git: flags.git ?? true,
      core,
    }
  } finally {
    p.close()
  }
}

function write(o: Options): void {
  // Checked before anything is written: the name is interpolated into
  // generated source, and the directory decides where that source lands.
  assertUsableName(o.name)
  assertInsideCwd(o.dir, process.cwd())
  assertDataOptions(o)

  // An existing directory is fine; an existing *app* is not. Overwriting
  // someone's package.json to scaffold over it is not recoverable.
  if (existsSync(join(o.dir, 'package.json'))) {
    stdout.write(`\n${bold('There is already a package.json in ' + o.dir + '.')}\n`)
    stdout.write(dim('  Choose an empty directory, or delete it first.\n'))
    exit(1)
  }

  if (existsSync(o.dir) && readdirSync(o.dir).some((f) => !f.startsWith('.'))) {
    stdout.write(`\n${dim(o.dir + ' is not empty; adding to it.')}\n`)
  }

  const files: [string, string | Uint8Array][] = [
    ['package.json', t.packageJson(o)],
    ['tsconfig.json', t.tsconfig(o)],
    ['vite.config.ts', t.viteConfig(o)],
    ['.gitignore', t.gitignore(o)],
    // Between markers, stamped: `rsc-kit agents` can bring it up to date.
    ['AGENTS.md', agentsSection(agentsOptions(o), undefined, o.press)],
    ['.mcp.json', t.mcp(o)],
    ['tests/app.test.ts', t.smokeTest(o)],
  ]

  // The client every action and query is built from, so the check is there
  // before the first. Both are called from a page, and an api has none.
  if (!o.api) files.push([`${o.sourceDir}/lib/action-client.ts`, t.actionClient(o)])
  if (!o.press) files.push(['README.md', t.readme(o)])
  if (o.api) files.push(...apiFiles(o))

  if (!o.press && !o.api) {
    files.push(
      [`${o.sourceDir}/app/layout.tsx`, t.layout(o)],
      [`${o.sourceDir}/app/page.tsx`, t.page(o)],
      [`${o.sourceDir}/app/welcome.css`, t.welcomeStyles],
      [`${o.sourceDir}/components/Counter.tsx`, t.counter(o)],
    )
  }

  // Bun's test runner reads the real server-only package, which throws on
  // import; a preload stubs it so an action file that carries the line is
  // still a function a test can call.
  if (o.host !== 'node') {
    files.push(['bunfig.toml', t.bunfig])
    files.push(['tests/preload.ts', t.testPreload])
  }
  if (o.tailwind && !o.press) files.push([`${o.sourceDir}/app/styles.css`, t.styles])
  if (o.env) {
    files.push([`${o.sourceDir}/env.ts`, t.env(o)])
  }
  if (o.env || d.hasDatabase(o)) files.push([`${o.sourceDir}/instrumentation.ts`, t.instrumentation(o)])
  if (o.env || d.hasDatabase(o)) files.push(['.env.example', t.envExample(o)])
  if (d.hasDatabase(o)) {
    files.push(['drizzle.config.ts', d.drizzleConfig(o)])
    files.push([`${o.sourceDir}/lib/database/index.ts`, d.database(o)])
    // --press has a schema and an auth.ts of its own, for the plugins it uses.
    if (!o.press) files.push([`${o.sourceDir}/lib/database/schema.ts`, d.databaseSchema(o)])
    if (o.db === 'postgres') files.push([`${o.sourceDir}/commands/migrate.ts`, d.migrateCommand(o)])
    files.push(['.env', d.dotEnv(o, () => randomBytes(32).toString('base64url'))])
  }
  if (o.auth) {
    if (!o.press) files.push([`${o.sourceDir}/lib/auth.ts`, d.auth(o)])
    files.push([`${o.sourceDir}/app/api/auth/[...all]/route.ts`, d.authRoute])
  }
  if (o.lint) files.push(['.oxlintrc.json', t.oxlintConfig(o)])
  // Installable: the manifest, the page a navigation with no network lands on,
  // and starter icons - files, found by name, nothing drawn at build.
  if (o.pwa) {
    files.push([`${o.sourceDir}/app/manifest.ts`, t.manifest(o)])
    files.push([`${o.sourceDir}/app/offline/page.tsx`, t.offlinePage])
    for (const [name, bytes] of Object.entries(STARTER_ICONS)) files.push([`${o.sourceDir}/app/${name}`, bytes()])
  }
  if (o.press) files.push(...pressFiles(o))

  const replaced: string[] = []

  for (const [path, contents] of files) {
    const full = join(o.dir, path)

    // wx: create, or fail. Scaffolding into a directory that already holds a
    // README, a .gitignore or a vite config used to replace them silently —
    // and a .gitignore is exactly the file whose loss is noticed late. The
    // package.json guard above does not cover them, and a directory holding
    // only dotfiles did not even produce the "not empty" notice.
    mkdirSync(dirname(full), { recursive: true })

    try {
      writeFileSync(full, contents, { flag: 'wx' })
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error

      // A .gitignore is merged, not skipped. The fresh clone of an empty
      // repository brings its own - GitHub writes one - and leaving it as it
      // was left the build output and .env, with its generated secret, one
      // `git add .` from being committed. Only the lines it lacks are added.
      if (path === '.gitignore' && typeof contents === 'string') {
        const have = readFileSync(full, 'utf-8')
        const lines = new Set(have.split('\n').map((line) => line.trim()))
        const missing = contents
          .split('\n')
          .filter((line) => line.trim() && !line.startsWith('#') && !lines.has(line.trim()))

        if (missing.length > 0) {
          writeFileSync(full, (have.endsWith('\n') ? have : have + '\n') + '\n# rsc-kit\n' + missing.join('\n') + '\n')
        }

        continue
      }

      replaced.push(path)
    }
  }

  if (replaced.length > 0) {
    stdout.write(`\n${bold('Left alone, because they already exist:')}\n`)
    for (const path of replaced) stdout.write(`  ${dim(path)}\n`)
  }
}

function run(command: string, args: string[], cwd: string, env: Record<string, string> = {}): boolean {
  const result = runTool(command, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } })

  return result.status === 0
}

function report(o: Options): void {
  const pm = o.host === 'node' ? 'npm run' : 'bun run'
  const steps = [
    `cd ${relativeish(o.dir)}`,
    ...(o.install ? [] : [o.host === 'node' ? 'npm install' : 'bun install']),
    ...(d.hasDatabase(o) && !migrated ? [`${pm} db:generate`] : []),
    ...(o.db === 'postgres' ? [`${pm} db:migrate`] : []),
    ...(o.press && !password ? [`${pm} db:seed`] : []),
    // dev first: it is what someone wants next, and it needs no build.
    `${pm} dev`,
    `${pm} build`,
    // A Worker has no start: wrangler runs it on workerd, or deploys it.
    ...(o.host === 'worker' ? [`${pm} preview`, `${pm} deploy`] : [`${pm} start`]),
  ]

  stdout.write(`\n${bold('Done.')} ${dim(o.dir)}\n\n`)
  for (const step of steps) stdout.write(`  ${cyan(step)}\n`)
  stdout.write(
    `\n${dim(`${o.api ? 'Routes' : 'Pages'} live in ${o.sourceDir}/app. Where it deploys is the Nitro preset in vite.config.ts.`)}\n\n`,
  )

  if (o.db === 'postgres') {
    stdout.write(`${bold('Postgres.')} DATABASE_URL in .env names the database; create it before db:migrate.\n\n`)
  }

  if (o.api) {
    stdout.write(
      `${bold('Try')} ${cyan('http://localhost:3000/api/greetings?name=Ada')} once dev runs.\n` +
        dim(`  The OpenAPI document is at /openapi.json${o.mcp ? ', and AI apps connect to /mcp' : ''}.\n\n`),
    )
  }

  if (o.press) {
    stdout.write(
      `${bold('The admin panel')} is at ${cyan('http://localhost:3000/admin')} once dev runs.\n` +
        (password
          ? `  Email     ${ADMIN_EMAIL}\n  Password  ${password}\n` +
            dim('  Shown once. Change it in the panel, under Profile.\n\n')
          : dim(
              `  db:seed adds the sample data and ${o.tenants ? 'the owner of its two teams' : 'an admin'}, and shows the password.\n\n`,
            )),
    )
  } else if (o.auth) {
    stdout.write(
      `${bold('Better Auth')} is set up in ${o.sourceDir}/lib/auth.ts` +
        (o.api
          ? ' and answers under /api/auth.\n\n'
          : '. There are no login pages yet:\n' +
            dim(
              '  https://docs.rsc-kit.dev/guides/authentication shows how to write them, and --kit js has them made.\n\n',
            )),
    )
  }

  if (o.pwa) {
    stdout.write(
      `${bold('Installable.')} Replace the starter icons in ${o.sourceDir}/app with your own - same names.\n` +
        dim(`  For iOS launch screens add apple-splash-WIDTHxHEIGHT.png; the PWA guide has the sizes.\n\n`),
    )
  }
}

/** A path the user can paste, when it is under where they are. */
function relativeish(dir: string): string {
  const cwd = process.cwd()

  const below = relative(cwd, dir)

  return below && !below.startsWith('..') && !isAbsolute(below) ? below : dir
}
