import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

// What the generator needs to know, and how it is asked.
//
// Every question has a flag, so the same generator runs unattended: a template
// nobody can script is a template CI cannot check.

/**
 * Where the app runs, which is now a Nitro preset rather than a server we write.
 *
 * hono and elysia are gone. They were never deployment targets — they were
 * "mount the handler inside my framework", and Nitro owns the server now.
 * createRscHandler is still exported, so mounting it by hand is still a thing
 * anyone can do; there is simply no template for it.
 */
export type Host = 'bun' | 'node' | 'worker' | 'laravel'
export type Compiler = 'none' | 'oxc' | 'babel'

/**
 * What a Laravel app's renderer runs on. The host is always `laravel` there,
 * so `--host` cannot say it: Node unless the app's own lockfile says Bun.
 */
export type Runtime = 'node' | 'bun'

/**
 * The validation library, asked once because everything schema-shaped hangs
 * off it: typed environment variables, `action.input(schema)`, a form's
 * schema, a page's `searchParams`. All three speak Standard Schema, which is
 * what the engine reads, so none is special-cased anywhere else.
 */
export type Validation = 'none' | 'zod' | 'valibot' | 'arktype'

export interface Options {
  dir: string
  name: string
  host: Host
  compiler: Compiler
  tailwind: boolean
  lint: boolean
  /** Where the app/ route tree lives, relative to the project. */
  sourceDir: string
  /**
   * Where host calls go, for a backed host. Laravel's own url, so a server
   * component's rpc() reaches the application it is rendering for.
   */
  backend?: string
  validation: Validation
  /** A Laravel app's renderer: see Runtime. Read for no other host. */
  runtime?: Runtime
  /**
   * Typed environment variables through @t3-oss/env-core, read once at
   * startup and refused with the variable named when one is missing or wrong.
   * Needs a validation library; asked only when one was chosen.
   */
  env: boolean
  /**
   * An installable app: works with no network, and can be added to a home
   * screen. Turns on `offline`, and writes a manifest, an /offline page and
   * starter icons. Off by default - a service worker outlives the code that
   * installed it, so it is a decision to take on purpose.
   */
  pwa: boolean
  /**
   * A Content-Security-Policy on every page: `contentSecurityPolicy: {}`,
   * which the engine fills with the hash or nonce each page's own inline code
   * needs. On by default - a new app has nothing it would refuse, and the day
   * a third-party script arrives the browser names the directive to extend.
   */
  csp: boolean
  /**
   * shadcn/ui, set up by its own CLI once dependencies are installed, then
   * told this is an RSC app - it sees a plain Vite project and writes
   * `"rsc": false`, and its interactive components then lack "use client".
   * Needs Tailwind.
   */
  shadcn?: boolean
  install: boolean
  git: boolean
  /** What to depend on for the engine. A path makes a local checkout testable. */
  core: string
}

/**
 * What the prompt offers, which is not every Host.
 *
 * `laravel` is missing on purpose: it is never scaffolded, only added to an
 * application that already exists — so init detects it and nothing asks. A
 * question whose only right answer is "the framework I am already in" is a
 * question with a wrong answer available.
 */
export const VALIDATIONS: { value: Validation; label: string; hint: string }[] = [
  { value: 'zod', label: 'Zod', hint: 'the one most examples are written in' },
  { value: 'valibot', label: 'Valibot', hint: 'the same idea, a tenth of the bytes in the browser' },
  { value: 'arktype', label: 'ArkType', hint: 'TypeScript syntax as a string, fastest at runtime' },
  { value: 'none', label: 'None', hint: 'add one later; forms and actions take any Standard Schema' },
]

export function assertValidation(value: string): Validation {
  if (value === 'none' || value === 'zod' || value === 'valibot' || value === 'arktype') return value

  throw new Error(`--validation must be one of zod, valibot, arktype or none; got ${JSON.stringify(value)}`)
}

export function assertCompiler(value: string): Compiler {
  if (value === 'none' || value === 'oxc' || value === 'babel') return value

  throw new Error(`--compiler must be none, oxc or babel; got ${JSON.stringify(value)}`)
}

export function assertRuntime(value: string): Runtime {
  if (value === 'node' || value === 'bun') return value

  throw new Error(`--runtime must be node or bun; got ${JSON.stringify(value)}`)
}

export const HOSTS: { value: Host; label: string; hint: string }[] = [
  { value: 'bun', label: 'Bun', hint: 'and compiles to a single binary' },
  { value: 'node', label: 'Node', hint: 'the default everywhere else' },
  { value: 'worker', label: 'Cloudflare Workers', hint: 'deployed with wrangler, not started' },
]

/**
 * `--host` reaches `preset()`, which has a fallback branch — so an unknown
 * value would not fail, it would quietly scaffold a Bun app. The names that
 * used to be valid here (`hono`, `elysia`) are exactly the ones someone still
 * has in a script, so being told is the point.
 */
function assertHost(value: string): Host {
  if (value === 'laravel' || HOSTS.some((host) => host.value === value)) return value as Host

  throw new Error(
    `Unknown --host=${value}. Pick one of: ${HOSTS.map((host) => host.value).join(', ')}. ` +
      'Anywhere else is a Nitro preset in vite.config.ts, not a flag here.',
  )
}

/**
 * Not asked as a three-way.
 *
 * The compiler has a native implementation and a Babel one, and they produce
 * the same transform — one is just faster to run. Asking which is asking the
 * user to make a build-performance decision on our behalf, in a project whose
 * whole argument is performance. So the prompt is yes/no and the answer is
 * oxc; `--compiler=babel` is there for when the experimental one misbehaves.
 */
export const DEFAULT_COMPILER: Compiler = 'oxc'

/**
 * The published version range, when there is no checkout to prefer.
 *
 * Derived from this package's own version rather than written down, because a
 * constant here is a second place to remember at release time — and forgetting
 * it is silent. `create-rsc-kit@0.2.0` shipped scaffolding apps that depended
 * on `^0.1.0`, so every new project got the previous engine and nothing said
 * so: the app built, ran, and printed a legend from the older release.
 *
 * The two packages are published in lockstep, so this package's version is the
 * engine's version.
 */
export function publishedCore(fromDir = dirname(fileURLToPath(import.meta.url))): string {
  for (let dir = fromDir, up = 0; up < 4; up++) {
    const manifest = join(dir, 'package.json')

    if (existsSync(manifest)) {
      try {
        const { name, version } = JSON.parse(readFileSync(manifest, 'utf-8'))

        if (name === 'create-rsc-kit' && typeof version === 'string') {
          return `^${version}`
        }
      } catch {
        // Keep walking up.
      }
    }

    dir = dirname(dir)
  }

  // Unreachable from a published install, and better than pinning a version
  // that will be wrong the moment it is written.
  return 'latest'
}

/**
 * What to depend on for the engine.
 *
 * Run from a checkout — linked, or straight out of the repo — the sibling
 * package is what the author means, and pointing at npm instead fails the
 * install on a version that may not exist yet. Installed from npm there is no
 * sibling and the range is right.
 */
export function defaultCore(fromDir: string): string {
  let dir = fromDir

  for (let up = 0; up < 6; up++) {
    const core = join(dir, 'packages/core/package.json')

    if (existsSync(core)) {
      try {
        const name = JSON.parse(readFileSync(core, 'utf-8')).name

        if (name === '@rsc-kit/core') return 'file:' + join(dir, 'packages/core')
      } catch {
        // Unreadable is the same as absent.
      }
    }

    const parent = dirname(dir)

    if (parent === dir) break

    dir = parent
  }

  return publishedCore()
}

/**
 * The flags, with --yes as its own answer rather than a host.
 *
 * It used to set `host = 'bun'`, because both entry points read "a host was
 * named" as "do not prompt". That silently overrode detection: `rsc-kit init
 * -y` in a Hono project — or a Laravel one — generated a Bun server for it,
 * having detected the right answer and then thrown it away.
 */
export type Flags = Partial<Options> & { help?: boolean; init?: boolean; yes?: boolean; kit?: string }

export function parseArgs(argv: string[]): Flags {
  const out: Flags = {}

  // `--source-dir src` as well as `--source-dir=src`: the help shows the
  // first, and it was read as the project's directory instead.
  // `--kit js` the same way: it is how both kits' READMEs write it.
  // Every flag that takes a value takes it either way: `--host node` was
  // dropped where `--host=node` was read.
  const spaced = ['--source-dir', '--kit', '--host', '--runtime', '--compiler', '--validation', '--core', '--backend']
  const args = argv.flatMap((arg, i) =>
    spaced.includes(arg)
      ? i === argv.length - 1
        ? [arg]
        : []
      : spaced.includes(argv[i - 1]!)
        ? [argv[i - 1] + '=' + arg]
        : [arg],
  )

  for (const arg of args) {
    if (arg === '--help' || arg === '-h') out.help = true
    else if (arg === '--yes' || arg === '-y') out.yes = true
    else if (arg === '--no-install') out.install = false
    else if (arg === '--no-git') out.git = false
    else if (arg.startsWith('--source-dir=')) out.sourceDir = assertSourceDir(arg.slice(13))
    else if (arg.startsWith('--kit=')) out.kit = arg.slice(6)
    else if (arg === '--init') out.init = true
    else if (arg === '--lint') out.lint = true
    else if (arg === '--no-lint') out.lint = false
    else if (arg === '--tailwind') out.tailwind = true
    else if (arg === '--no-tailwind') out.tailwind = false
    else if (arg.startsWith('--host=')) out.host = assertHost(arg.slice(7))
    else if (arg.startsWith('--runtime=')) out.runtime = assertRuntime(arg.slice(10))
    else if (arg.startsWith('--compiler=')) out.compiler = assertCompiler(arg.slice(11))
    else if (arg.startsWith('--validation=')) out.validation = assertValidation(arg.slice(13))
    else if (arg === '--shadcn') out.shadcn = true
    else if (arg === '--pwa') out.pwa = true
    else if (arg === '--no-pwa') out.pwa = false
    else if (arg === '--csp') out.csp = true
    else if (arg === '--no-csp') out.csp = false
    else if (arg === '--env') out.env = true
    else if (arg === '--no-env') out.env = false
    else if (arg.startsWith('--core=')) out.core = arg.slice(7)
    else if (arg.startsWith('--backend=')) out.backend = arg.slice(10)
    else if (!arg.startsWith('-')) out.dir ??= arg
    // A flag nothing reads is a mistake, and the answer to one was to carry
    // on: `--no-instal` installed, and `--hots=node` scaffolded for Bun.
    else throw new Error(`Unknown option ${arg}. Run with --help for the list.`)
  }

  return out
}

/**
 * A directory name that is safe to be a package name and to interpolate.
 *
 * The name reaches a TypeScript string literal, JSX text and a package.json
 * field. Escaping it differently at each of those is three chances to get one
 * wrong — an apostrophe alone produced a generated file that would not parse,
 * and a name containing a template expression produced one that executed. So
 * it is checked once, against what npm already allows a package to be called.
 */
/**
 * The source directory is joined to the app's and written into
 * vite.config.ts as a string: below the app, and nothing a literal would
 * have to escape. `../x` wrote beside the app it was scaffolding.
 */
export function assertSourceDir(value: string): string {
  const dir = value.replace(/^\.\//, '').replace(/\/+$/, '')

  if (/^[\w.-]+(\/[\w.-]+)*$/.test(dir) && !dir.split('/').some((part) => part === '..' || part === '.')) return dir

  throw new Error(`--source-dir must be a directory inside the app, like src or app/src; got ${JSON.stringify(value)}`)
}

const SAFE_NAME = /^[a-z0-9][a-z0-9._-]*$/i

export function assertUsableName(name: string): void {
  if (SAFE_NAME.test(name) && name.length <= 214) return

  throw new Error(
    `Not a usable project name: ${JSON.stringify(name)}. ` +
      'Use letters, digits, dots, dashes and underscores — it becomes the package name ' +
      'and is written into generated source.',
  )
}

/**
 * Where the app is written, refusing anywhere that is not below here.
 *
 * A generator that writes outside the directory it was pointed at is a
 * generator nobody can run without reading it first.
 */
export function assertInsideCwd(dir: string, cwd: string): void {
  // By the platform's own rules: `cwd + '/'` refused every directory on Windows.
  const below = relative(cwd, dir)
  const inside = below === '' || (!below.startsWith('..') && !isAbsolute(below))

  if (inside) return

  throw new Error(
    `Refusing to write outside the current directory: ${dir}. ` +
      'Change into the directory you want the app in and run it there.',
  )
}

export const HELP = `
  create-rsc-kit — scaffold an RSC app

  Usage
    create-rsc-kit <dir> [options]
    bun create rsc-kit@latest <dir> [options]

  Starter kits - a finished app with auth and settings, downloaded and set up
    create-rsc-kit <dir> --kit js       JavaScript: Bun or Node, SQLite, nothing behind it
    create-rsc-kit <dir> --kit go       a Go server behind the renderer
    (Laravel: laravel new my-app --using=rsc-kit/laravel-starter-kit)

  Options
    --host=bun|node|worker        where it runs — picks the Nitro preset
    --compiler=none|oxc|babel     React Compiler (prompt offers oxc; babel by flag)
    --tailwind / --no-tailwind    include Tailwind
    --lint / --no-lint            include oxlint
    --validation=zod|valibot|arktype|none
                                  the schema library; forms, actions and env use it
    --env / --no-env              typed environment variables (@t3-oss/env-core)
    --pwa / --no-pwa              installable: offline, a manifest, starter icons (default: no)
    --csp / --no-csp              a Content-Security-Policy on every page (default: yes)
    --shadcn                      shadcn/ui, initialised for RSC; needs Tailwind
    --source-dir <dir>            where app/ lives (default: src)
    --backend=<url>               a backend answering host calls — a Go server, say,
                                  at http://127.0.0.1:8080; writes .env with a secret
    --init                        add to the project here, rather than scaffold
    --core=<spec>                 engine dependency, e.g. file:../rsc-kit/packages/core
    --no-install                  skip installing dependencies
    --no-git                      skip git init
    --yes                         accept every default, ask nothing
                                  (-y too, but \`bun create\` takes -y as its own)
    -h, --help                    this
`
