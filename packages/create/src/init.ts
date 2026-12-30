// Adding RSC to a project that already exists.
//
// Scaffolding writes whatever it likes into an empty directory. This cannot:
// the vite config, the server and package.json are already someone's, and they
// are the three files most likely to hold work that took a while to get right.
//
// So the rule here is that nothing existing is ever rewritten. New files are
// written, missing dependencies are added, and for anything already present
// the exact edit is printed for the reader to make. A tool that silently
// reformats a working server has to be right about more than it can know.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { argv, cwd, exit, stdout } from 'node:process'

import { DEFAULT_COMPILER, parseArgs, publishedCore } from './options.js'
import { setUpShadcn } from './shadcn.js'
import { Prompter, bold, cyan, dim } from './prompt.js'

import type { Host, Options } from './options.js'
import * as t from './templates.js'
import { agentsOptions, agentsSection, readStamp } from './agents.js'

export interface Detected {
  /** What the project's package.json says it already depends on. */
  deps: Record<string, string>
  host: Host | null
  sourceDir: string | null
  viteConfig: string | null
  hasReact: boolean
  hasTailwind: boolean
  hasTypeScript: boolean
  packageJson: Record<string, unknown>
  /** What package.json was indented with, kept when it is written back. */
  packageJsonIndent: string
}

/** What a step did, for the report at the end. */
export interface Step {
  kind: 'wrote' | 'merged' | 'manual' | 'skipped'
  what: string
  detail?: string
}

// Nothing here detects a host any more: a host is a Nitro preset, and Nitro
// is added to whatever project this runs in.
const HOST_PACKAGES: Record<string, Host> = {}

/**
 * What is already here.
 *
 * Every answer is a guess the caller can override — the point is to not ask
 * about things the project has already decided.
 */
/**
 * What a directory can hold and still be a place to start an app: a fresh
 * clone of an empty repository - its README, its licence, its .gitignore.
 * The scaffold never overwrites, so these are left as they are.
 */
const FRESH = /^(\.git|\.DS_Store|\.gitignore|\.gitattributes|\.editorconfig|README(\..+)?|LICEN[CS]E(\..+)?)$/i

/** Whether there is nothing here but what a new repository starts with. */
export function isFreshDirectory(dir: string): boolean {
  return readdirSync(dir).every((name) => FRESH.test(name))
}

/**
 * The indentation a JSON file already uses, so writing it back changes only
 * what init added. A package.json at four spaces, rewritten at two, put every line of the app's own file in the diff.
 */
export function jsonIndent(text: string): string {
  return /^[{[][^\S\n]*\n([ \t]+)\S/.exec(text)?.[1] ?? '  '
}

export function detect(dir: string): Detected {
  const pkgPath = join(dir, 'package.json')
  const pkgText = readFileSync(pkgPath, 'utf-8')
  const packageJson = JSON.parse(pkgText) as Record<string, unknown>

  const deps: Record<string, string> = {
    ...((packageJson.dependencies as Record<string, string>) ?? {}),
    ...((packageJson.devDependencies as Record<string, string>) ?? {}),
  }

  let host: Host | null = null

  for (const [pkg, value] of Object.entries(HOST_PACKAGES)) {
    if (deps[pkg]) host = value
  }

  // No framework named, so it comes down to which runtime's types are here.
  // Bun is the default because a project with neither is more likely to be
  // reaching for this from Bun than from bare node:http.
  if (!host) host = deps['@types/node'] && !deps['@types/bun'] ? 'node' : 'bun'

  return {
    deps,
    host,
    sourceDir: ['src', 'app'].find((d) => existsSync(join(dir, d))) ?? null,
    viteConfig: ['vite.config.ts', 'vite.config.js', 'vite.config.mts'].find((f) => existsSync(join(dir, f))) ?? null,
    hasReact: Boolean(deps.react),
    hasTailwind: Boolean(deps.tailwindcss),
    hasTypeScript: existsSync(join(dir, 'tsconfig.json')),
    packageJson,
    packageJsonIndent: jsonIndent(pkgText),
  }
}

/**
 * The major a range starts at, or null when it is not one.
 *
 * Deliberately crude — `file:` specs, `latest`, `workspace:*` and git urls all
 * come back null and are left alone. It only has to answer one question, and
 * only where the answer is unambiguous.
 */
function major(range: string): number | null {
  const match = /^\D*(\d+)\./.exec(range)

  return match ? Number(match[1]) : null
}

/**
 * Add the dependencies the engine needs, without touching versions already
 * chosen. A project on React 19.3 does not want to be pinned back to ours.
 *
 * Except when what is already there is too OLD, which is not the same thing
 * and happens: a project on an older Vite major. Leaving it silently is how an
 * install ends in a build failing on a plugin API that does not exist yet —
 * an error naming neither Vite nor this package. So a major below what the
 * engine needs is reported as an edit to make, and nothing is upgraded on
 * someone's behalf: a Vite major is their decision, and it moves their own
 * asset pipeline too.
 */
function mergeDependencies(o: Options, found: Detected): Step[] {
  const pkg = found.packageJson
  const wanted = JSON.parse(t.packageJson(o)) as {
    dependencies: Record<string, string>
    devDependencies: Record<string, string>
  }

  const steps: Step[] = []
  const added: string[] = []
  const tooOld: string[] = []

  for (const [field, incoming] of [
    ['dependencies', wanted.dependencies],
    ['devDependencies', wanted.devDependencies],
  ] as const) {
    const current = (pkg[field] as Record<string, string>) ?? {}

    for (const [name, range] of Object.entries(incoming)) {
      // Already declared anywhere: leave it exactly as it is.
      if (found.deps[name]) {
        const have = major(found.deps[name])
        const want = major(range)

        if (have !== null && want !== null && have < want) {
          tooOld.push(`${name} ${found.deps[name]} → ${range}`)
        }

        continue
      }

      current[name] = range
      added.push(name)
    }

    if (Object.keys(current).length > 0) {
      pkg[field] = Object.fromEntries(Object.entries(current).sort(([a], [b]) => a.localeCompare(b)))
    }
  }

  steps.push(
    added.length > 0
      ? { kind: 'merged', what: 'package.json', detail: `added ${added.join(', ')}` }
      : { kind: 'skipped', what: 'package.json dependencies', detail: 'everything needed is already here' },
  )

  if (tooOld.length > 0) {
    steps.push({
      kind: 'manual',
      what: 'versions already here that the engine cannot build with',
      detail: `left alone — upgrade them yourself, the build fails on the old ones:\n      ` + tooOld.join('\n      '),
    })
  }

  return steps
}

/**
 * A framework's own scripts, exactly as Vite's templates ship them.
 *
 * Matched by value, not by name. `dev` meaning `vite` is a script nobody
 * chose; `dev` meaning anything else is somebody's work and is not ours to
 * reason about.
 */
const STOCK: Record<string, string[]> = {
  dev: ['vite'],
  build: ['vite build'],
}

/**
 * The two pipelines, under one name.
 *
 * `npm run dev` already means the asset pipeline, and after this it has to
 * mean the renderer too — so it means both. Anything else asks a
 * developer to learn a second command for the thing they already have a
 * command for, and the one they know would silently stop being enough.
 *
 * Sequential for a build because it has to be — the outputs are independent
 * but a failure in either should stop the deploy. Parallel for dev because
 * both are long-lived servers.
 */
function combine(name: string, theirs: string, ours: string): string {
  return name === 'dev' ? `concurrently -k -n assets,rsc -c blue,magenta "${theirs}" "${ours}"` : `${theirs} && ${ours}`
}

/**
 * Scripts, never over one that somebody wrote.
 *
 * Three outcomes. A name that is free is taken. A name holding the framework's
 * own script is combined, so the command keeps doing what it did and starts
 * doing this as well. A name holding anything else is left completely alone,
 * and the RSC command goes to `rsc:<name>` with the reason reported — a tool
 * that quietly replaces a working build script loses someone's trust
 * permanently, and it only has to be wrong once.
 */

/**
 * This tool's instructions, added to an existing AGENTS.md or written as one.
 *
 * Someone else's instructions are not a file to rewrite, but a delimited
 * section at the end is not a rewrite: theirs stay exactly as written above
 * it, the markers say what is ours, and a second run finds the markers and
 * leaves it be. A project that already has an AGENTS.md is the project whose
 * agents most need to hear how this works.
 */
function mergeAgents(dir: string, o: Options): Step {
  const path = join(dir, 'AGENTS.md')

  if (!existsSync(path)) {
    writeFileSync(path, agentsSection(agentsOptions(o), dir))

    return { kind: 'wrote', what: 'AGENTS.md' }
  }

  const existing = readFileSync(path, 'utf8')

  if (readStamp(existing) !== null || /rsc-kit/i.test(existing)) {
    return {
      kind: 'skipped',
      what: 'AGENTS.md',
      detail: 'already covers rsc-kit - rsc-kit agents brings it up to date',
    }
  }

  writeFileSync(path, existing.replace(/\s*$/, '\n\n') + agentsSection(agentsOptions(o), dir))

  return { kind: 'merged', what: 'AGENTS.md', detail: 'added a section at the end; yours is untouched above it' }
}

/**
 * The rsc-kit server, added to an existing .mcp.json or written as a new one.
 *
 * The file is a map of servers under `mcpServers`; a project with other
 * servers keeps them, and one that already lists rsc-kit is left alone. A
 * file that does not parse is not one to rewrite.
 */
function mergeMcp(dir: string, o: Options): Step {
  const path = join(dir, '.mcp.json')

  if (!existsSync(path)) {
    writeFileSync(path, t.mcp(o))

    return { kind: 'wrote', what: '.mcp.json' }
  }

  let existing: { mcpServers?: Record<string, unknown> }
  const text = readFileSync(path, 'utf8')

  try {
    existing = JSON.parse(text) as typeof existing
  } catch {
    return {
      kind: 'skipped',
      what: '.mcp.json',
      detail: 'already exists and is not JSON; add the rsc-kit server by hand',
    }
  }

  if (existing.mcpServers?.['rsc-kit']) {
    return { kind: 'skipped', what: '.mcp.json', detail: 'already lists rsc-kit' }
  }

  const ours = (JSON.parse(t.mcp(o)) as { mcpServers: Record<string, unknown> }).mcpServers['rsc-kit']

  existing.mcpServers = { ...(existing.mcpServers ?? {}), 'rsc-kit': ours }
  writeFileSync(path, JSON.stringify(existing, null, jsonIndent(text)) + '\n')

  return { kind: 'merged', what: '.mcp.json', detail: 'added the rsc-kit server beside the others' }
}

function mergeScripts(o: Options, found: Detected): Step[] {
  const pkg = found.packageJson
  const scripts = (pkg.scripts as Record<string, string>) ?? {}
  // Its own tests were not written to these rules, and it may have none.
  const wanted = t.scripts(o, o.sourceDir)

  const added: string[] = []
  const combined: string[] = []
  const renamed: string[] = []
  let needsConcurrently = false

  for (const [name, command] of Object.entries(wanted)) {
    const existing = scripts[name]

    if (existing === undefined) {
      scripts[name] = command
      added.push(name)
      continue
    }

    if (existing === command) continue

    if (STOCK[name]?.includes(existing.trim())) {
      // A stock script: the two are combined, so the command keeps doing
      // what it did as well.
      scripts[name] = combine(name, existing.trim(), command)
      combined.push(name)
      needsConcurrently ||= name === 'dev'
      continue
    }

    const fallback = `rsc:${name}`

    if (scripts[fallback] === undefined) scripts[fallback] = command

    renamed.push(`${name} is yours, so this one is ${fallback}`)
  }

  pkg.scripts = scripts

  const steps: Step[] = []

  if (added.length > 0) steps.push({ kind: 'merged', what: 'scripts', detail: added.join(', ') })

  if (combined.length > 0) {
    steps.push({
      kind: 'merged',
      what: combined.join(' and '),
      detail: 'now runs the asset pipeline AND the renderer',
    })
  }

  // Declared here rather than in the template, because whether it is needed
  // depends on what was already in package.json.
  if (needsConcurrently && !found.deps.concurrently) {
    const dev = (pkg.devDependencies as Record<string, string>) ?? {}

    dev.concurrently = '^9.0.0'
    pkg.devDependencies = Object.fromEntries(Object.entries(dev).sort(([a], [b]) => a.localeCompare(b)))
  }

  if (renamed.length > 0) {
    steps.push({
      kind: 'manual',
      what: 'scripts you wrote yourself',
      detail: `left alone:\n      ${renamed.join('\n      ')}`,
    })
  }

  return steps
}

/** oxlint's config, when it was asked for and the project has none. */
function lintConfig(o: Options, dir: string): Step[] {
  if (!o.lint) return []
  if (existsSync(join(dir, '.oxlintrc.json')))
    return [{ kind: 'skipped', what: '.oxlintrc.json', detail: 'already exists' }]

  writeFileSync(join(dir, '.oxlintrc.json'), t.oxlintConfig(o))

  return [{ kind: 'wrote', what: '.oxlintrc.json' }]
}

/** The plugin entry, written if there is no config and printed if there is. */
function viteConfig(o: Options, found: Detected, dir: string): Step[] {
  const file = t.configFile(o)
  const existing = found.viteConfig

  if (existing === null) {
    writeFileSync(join(dir, file), t.viteConfig(o))

    return [{ kind: 'wrote', what: file }]
  }

  return [manualPluginStep(o, existing)]
}

/** The edit to make by hand when a config the build cannot own is already there. */
function manualPluginStep(o: Options, existing: string): Step {
  const p = t.paths(o)
  const shown = `sourceDir: '${p.sourceDir}'`

  return {
    kind: 'manual',
    what: existing,
    detail:
      `add the plugin — it must come before any react() layer:\n` +
      `      import { rscKit } from '@rsc-kit/core/vite'\n\n` +
      `      plugins: [\n` +
      `        rscKit({ ${shown} }),\n` +
      `        …whatever you already have\n` +
      `      ]`,
  }
}

/** The route tree, only where there is not one already. */
function routes(o: Options, dir: string): Step[] {
  const appDir = join(dir, o.sourceDir, 'app')
  const steps: Step[] = []

  // The two files beside the tree are looked at whether or not the tree is
  // here: a project that already has pages is the one whose agents and
  // editor most need to know about this.
  steps.push(mergeAgents(dir, o), mergeMcp(dir, o))

  if (existsSync(join(appDir, 'layout.tsx')) || existsSync(join(appDir, 'page.tsx'))) {
    return [...steps, { kind: 'skipped', what: `${o.sourceDir}/app`, detail: 'a route tree is already here' }]
  }

  const files: [string, string][] = [
    [join(o.sourceDir, 'app/layout.tsx'), t.layout(o)],
    [join(o.sourceDir, 'app/page.tsx'), t.page(o)],
    [join(o.sourceDir, 'app/welcome.css'), t.welcomeStyles],
    [join(o.sourceDir, 'components/Counter.tsx'), t.counter(o)],
  ]

  if (o.tailwind) files.push([join(o.sourceDir, 'app/styles.css'), t.styles])
  files.push(['tests/app.test.ts', t.smokeTest(o)])

  for (const [path, contents] of files) {
    const full = join(dir, path)

    if (existsSync(full)) {
      steps.push({ kind: 'skipped', what: path, detail: 'already exists' })
      continue
    }

    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, contents)
    steps.push({ kind: 'wrote', what: path })
  }

  return steps
}

/**
 * A tsconfig, for a project that has none — and one line for a project that has.
 *
 * A JavaScript project may have none, and the route tree is .tsx — so with nothing here
 * an editor reports an error on every generated file and the `typecheck`
 * script has no configuration to read. Written only when absent, like
 * everything else.
 *
 * Where one exists it is not replaced, but `include` still has to name
 * `.rsc-kit`, because that is where the build writes its ambient declarations
 * and TypeScript will not find them otherwise. Not a style preference: a
 * directory whose name begins with a dot is outside the default `**\/*`, so a
 * project with no `include` at all misses them exactly like one that lists
 * only `src`. Measured both ways.
 *
 * Missing it is invisible — every file is written, the build passes, and Link
 * takes `string` again instead of the route union, so a link to a page that
 * does not exist compiles and 404s in the browser.
 */
/** JSON with comments, made JSON: comments outside strings removed, strings kept whole. */
function withoutComments(source: string): string {
  let out = ''
  let i = 0

  while (i < source.length) {
    const c = source[i]

    if (c === '"') {
      const end = source.indexOf('"', i + 1)
      let j = end

      // A quote escaped inside the string is not its end.
      while (j !== -1 && source[j - 1] === '\\') j = source.indexOf('"', j + 1)

      const close = j === -1 ? source.length : j + 1

      out += source.slice(i, close)
      i = close
      continue
    }

    if (c === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i)

      i = nl === -1 ? source.length : nl
      continue
    }

    if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2)

      i = end === -1 ? source.length : end + 2
      continue
    }

    out += c
    i++
  }

  return out
}

function tsconfig(o: Options, found: Detected, dir: string): Step[] {
  const path = join(dir, 'tsconfig.json')

  if (!found.hasTypeScript) {
    writeFileSync(path, t.tsconfig(o))

    return [{ kind: 'wrote', what: 'tsconfig.json' }]
  }

  // Edited in place, never reprinted: parsing and printing the file would
  // lose the comments a tsconfig is allowed to have and the formatting
  // someone chose. The entry goes in as text, at the front of the include
  // list that is there, or as a list of its own after the opening brace.
  const current = readFileSync(path, 'utf-8')

  // Comments are legal here and JSON.parse does not take them. Stripped
  // outside strings only: a glob like ".rsc-kit/**/*" holds "/*", and a
  // regex that did not know about strings read it as a comment opening,
  // ate the rest of the file, and reported the tsconfig this very tool
  // wrote as missing the entry it wrote.
  const include = (() => {
    try {
      const parsed = JSON.parse(withoutComments(current)) as { include?: unknown }

      return Array.isArray(parsed.include) ? (parsed.include as unknown[]) : null
    } catch {
      return null
    }
  })()

  if (include?.some((entry) => typeof entry === 'string' && entry.includes('.rsc-kit'))) {
    return [{ kind: 'skipped', what: 'tsconfig.json', detail: 'already includes .rsc-kit' }]
  }

  // An absent `include` is not an empty one — TypeScript's default covers the
  // project — but the default is `**\/*`, and a directory whose name begins
  // with a dot is outside it. So both cases need the entry, and a project with
  // no `include` needs `**\/*` written alongside it or it loses everything
  // else. Measured both ways.
  const opened = /"include"\s*:\s*\[/.exec(current)

  if (include && opened) {
    const at = opened.index + opened[0].length
    const rest = current.slice(at)
    // The list's own style: one entry per line, or all on one.
    const separator = /^\s*\n/.test(rest) ? rest.match(/^\s*\n(\s*)/)![0] : ' '

    writeFileSync(
      path,
      current.slice(0, at) +
        `${separator}"${TYPES_GLOB}",` +
        (separator === ' ' ? ' ' : '') +
        rest.replace(/^\s*\n/, ''),
    )

    return [{ kind: 'merged', what: 'tsconfig.json', detail: `added "${TYPES_GLOB}" to "include"` }]
  }

  const brace = current.indexOf('{')

  if (!include && brace !== -1) {
    writeFileSync(
      path,
      current.slice(0, brace + 1) + `\n  "include": ["**/*", "${TYPES_GLOB}"],` + current.slice(brace + 1),
    )

    return [{ kind: 'merged', what: 'tsconfig.json', detail: `added "include": ["**/*", "${TYPES_GLOB}"]` }]
  }

  return [
    {
      kind: 'manual',
      what: 'tsconfig.json',
      detail: `add "${TYPES_GLOB}" to "include", or typed routes fall back to string`,
    },
  ]
}

/** Where the build writes its ambient declarations, as a tsconfig include. */
const TYPES_GLOB = '.rsc-kit/**/*'

/** Ignore the files the build rewrites into the source dir on every run. */
function gitignore(dir: string): Step[] {
  const path = join(dir, '.gitignore')
  // The declarations the build writes into .rsc-kit, and everything it
  // builds: Nitro's output, dist (the compiled binary or a static export) and
  // *.bun-build, what bun build --compile leaves behind in the project.
  const generated = ['.rsc-kit/']
  const outputs = ['.output', 'dist', '*.bun-build']

  const current = existsSync(path) ? readFileSync(path, 'utf-8') : ''
  const missing = [...generated, ...outputs].filter(
    (line) => !current.split('\n').some((existing) => existing.trim() === line),
  )

  if (missing.length === 0)
    return [{ kind: 'skipped', what: '.gitignore', detail: 'already covers the generated files' }]

  // The blank line separates this block from whatever was above it, so there
  // is nothing to separate from when the file is new.
  const head = current === '' ? '' : current.endsWith('\n') ? current + '\n' : current + '\n\n'

  writeFileSync(path, head + '# The RSC build: rewritten every run, and what it builds.\n' + missing.join('\n') + '\n')

  return [{ kind: 'merged', what: '.gitignore', detail: `added ${missing.length} generated paths` }]
}

/** Everything, in the order a reader would want to hear about it. */
export function initialise(o: Options, found: Detected, dir: string): Step[] {
  const steps = [
    ...routes(o, dir),
    ...viteConfig(o, found, dir),
    ...tsconfig(o, found, dir),
    ...gitignore(dir),
    ...lintConfig(o, dir),
    ...mergeDependencies(o, found),
    ...mergeScripts(o, found),
  ]

  writeFileSync(join(dir, 'package.json'), JSON.stringify(found.packageJson, null, found.packageJsonIndent) + '\n')

  return steps
}

const INIT_HELP = `
  rsc-kit init — add RSC to the project in this directory

  An empty directory, or a fresh clone of an empty repository, becomes a new
  app.

  Nothing existing is rewritten. New files are written; a file that is a list
  gets our entry added to it - .mcp.json, AGENTS.md, tsconfig.json's include -
  with yours left as written; and for anything else already there the
  exact edit is printed for you to make.

  Options
    --source-dir <dir>   where app/ should live (detected, usually src)
    --host=…             bun | node | worker (detected from your deps)
    --compiler=…         none | oxc | babel
    --tailwind / --no-tailwind
                         Tailwind; only if it is already there unless asked
    --shadcn             shadcn/ui for RSC: marks an existing components.json
                         "rsc": true, or runs shadcn's init after the install
    --lint / --no-lint   oxlint: .oxlintrc.json, lint scripts over the source
                         directory; not asked where oxlint or ESLint is already
    -y, --yes            accept what was detected, ask nothing
    -h, --help           this
`

/**
 * Add RSC to a project that already exists.
 *
 * Almost everything is detected rather than asked: which server the project
 * already uses, where its source lives, whether React and Tailwind are already
 * there. A question about something the project has already decided is a
 * question with a wrong answer available.
 */
export async function runInit(args: string[]): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    stdout.write(INIT_HELP)

    return
  }

  const dir = cwd()

  if (!existsSync(join(dir, 'package.json'))) {
    // Nothing here at all - an empty directory, or a fresh clone of an empty
    // repository: there is nothing to add to, so this is a new app, and
    // `init` makes one here rather than sending someone to a second command
    // that does the same thing. The scaffolder reads its arguments at import;
    // it is handed this directory and whatever flags init was given.
    if (isFreshDirectory(dir)) {
      argv.splice(2, argv.length - 2, '.', ...args)
      await import('./index.js')

      return
    }

    stdout.write(
      `\n${bold('Nothing here to add to.')}\n` +
        `  init adds RSC to a project that already exists - one with a package.json -\n` +
        `  or starts one in an empty directory. This one has files and no project.\n` +
        `  To start a new app beside them:\n` +
        `  ${cyan('bun create rsc-kit@latest my-app')}\n\n`,
    )
    exit(1)
  }

  const flags = parseArgs(args)

  // An app that exists has its own database, or its own reasons not to.
  if ((flags.db !== undefined && flags.db !== 'none') || flags.auth) {
    stdout.write(
      `\n${bold('Not set up.')} --db and --auth are for a new app. In one you have, follow\n` +
        `  https://docs.rsc-kit.dev/guides/authentication\n\n`,
    )
    exit(1)
  }

  const found = detect(dir)
  const unattended = flags.yes === true || flags.host !== undefined

  stdout.write(`\n${bold('Adding rsc-kit')} ${dim(dir)}\n\n`)
  stdout.write(`  ${dim('server')}      ${found.host}${flags.host ? '' : dim('  (detected)')}\n`)
  stdout.write(`  ${dim('source')}      ${flags.sourceDir ?? found.sourceDir ?? 'src'}\n`)
  stdout.write(`  ${dim('react')}       ${found.hasReact ? 'already here' : 'will be added'}\n`)

  stdout.write('\n')

  let compiler = flags.compiler ?? 'none'
  let tailwind = flags.tailwind ?? found.hasTailwind
  let shadcn = flags.shadcn === true
  // Set up already: the question is only whether to mark it for RSC.
  const hasShadcn = existsSync(join(dir, 'components.json'))
  // Already linting - oxlint, or ESLint, which an app moves off on purpose
  // rather than because an installer asked - is not asked again; with no
  // answer (--yes), a linter is not added to a project that did not ask.
  const lints = Boolean(found.deps.oxlint || found.deps.eslint || existsSync(join(dir, '.oxlintrc.json')))
  let lint = flags.lint === true && !found.deps.oxlint

  if (!unattended) {
    const p = new Prompter()

    try {
      compiler = flags.compiler ?? ((await p.confirm('React Compiler', true)) ? DEFAULT_COMPILER : 'none')
      if (flags.tailwind === undefined && !found.hasTailwind) {
        tailwind = await p.confirm('Tailwind CSS', false)
      }
      // Only with Tailwind: shadcn's components are styled with it.
      if (flags.shadcn === undefined && (tailwind || found.hasTailwind)) {
        shadcn = hasShadcn
          ? await p.confirm('components.json is here: set "rsc": true for shadcn', true)
          : await p.confirm('shadcn/ui', false)
      }
      if (flags.lint === undefined && !lints) {
        lint = await p.confirm('oxlint', true)
      }
    } finally {
      p.close()
    }
  }

  // shadcn's components are styled with Tailwind; without it they render bare.
  if (shadcn && !tailwind && !found.hasTailwind) {
    stdout.write(`${bold('Not set up.')} --shadcn needs Tailwind: pass --tailwind too.\n\n`)
    exit(1)
  }

  const options = {
    dir,
    name: 'app',
    host: flags.host ?? found.host ?? 'bun',
    compiler,
    tailwind,
    lint,
    // An existing project has its own schema library and env handling, so
    // init asks about neither.
    validation: 'none' as const,
    env: false,
    // Adding to a project writes no service worker; that is a decision for
    // the app, and create --pwa is where it is offered.
    pwa: false,
    // Nor a policy: an existing project may load scripts it would refuse.
    csp: false,
    sourceDir: flags.sourceDir ?? found.sourceDir ?? 'src',
    install: false,
    git: false,
    core: flags.core ?? publishedCore(),
  }

  const steps = initialise(options, found, dir)

  const mark = { wrote: cyan('+'), merged: cyan('~'), manual: bold('!'), skipped: dim('·') }

  stdout.write(`${bold('Done.')}\n\n`)

  for (const step of steps) {
    stdout.write(`  ${mark[step.kind]} ${step.what}${step.detail ? dim('  — ' + step.detail) : ''}\n`)
  }

  const manual = steps.filter((s) => s.kind === 'manual')

  // What the closing lines say to run: they said `bun run dev` after an npm
  // project once.
  const pm = options.host === 'node' ? 'npm' : 'bun'

  // After the install: shadcn's init reads the dependencies, and its
  // components need them. A project already using shadcn is only marked.
  if (shadcn)
    setUpShadcn({
      dir,
      host: options.host,
      unattended,
      installed: false,
      stylesheet: join(options.sourceDir, 'app/styles.css'),
    })

  if (manual.length > 0) {
    stdout.write(`\n${bold('Then, by hand:')} the steps marked ! above.\n\n`)

    return
  }

  stdout.write(`\n  ${cyan(`${pm} install`)} and you are ready.\n\n`)
}
