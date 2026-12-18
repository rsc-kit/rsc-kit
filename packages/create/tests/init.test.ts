/**
 * Adding rsc-kit to a project that already exists.
 *
 * Every test here is about restraint. init writes into someone's working
 * project, and the failures that matter are not crashes — they are a vite
 * config quietly replaced, a `dev` script repointed at something else, a
 * committed hot file sending every other machine to a dev server that is not
 * running there. So most of these assert what it left alone.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { detect, initialise, projectMarker } from '../src/init'
import type { Options } from '../src/options'

const made: string[] = []

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A directory holding the files a project of this shape would have. */
function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'rsc-init-'))

  made.push(dir)

  for (const [path, contents] of Object.entries(files)) {
    const full = join(dir, path)

    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, contents)
  }

  return dir
}

/** What a Laravel application looks like on disk, as far as detection cares. */
const LARAVEL = {
  artisan: '#!/usr/bin/env php',
  'composer.json': '{"name":"laravel/laravel"}',
  'package.json': JSON.stringify({
    private: true,
    type: 'module',
    scripts: { dev: 'vite', build: 'vite build' },
    devDependencies: { vite: '^7.0.4', 'laravel-vite-plugin': '^2.0.0' },
  }),
  'vite.config.js': "import laravel from 'laravel-vite-plugin'\nexport default {}",
  '.gitignore': '/vendor\n/node_modules\n',
}

const options = (dir: string, over: Partial<Options> = {}): Options => ({
  dir,
  name: 'app',
  host: 'laravel',
  compiler: 'none',
  tailwind: false,
  lint: false,
  sourceDir: 'resources/js',
  install: false,
  git: false,
  core: '^0.1.0',
  backend: 'http://my-app.test',
  ...over,
})

const run = (dir: string, over: Partial<Options> = {}) => {
  const found = detect(dir)

  return { found, steps: initialise(options(dir, { host: found.host ?? 'bun', ...over }), found, dir) }
}

const pkg = (dir: string) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8'))

describe('detection', () => {
  test('an application with artisan and composer.json is Laravel', () => {
    const found = detect(project(LARAVEL))

    expect(found.laravel).toBe(true)
    expect(found.host).toBe('laravel')
  })

  test("Bun's lockfile is noticed, the text one and the binary one", () => {
    expect(detect(project(LARAVEL)).bunLock).toBe(false)
    expect(detect(project({ ...LARAVEL, 'bun.lock': '' })).bunLock).toBe(true)
    expect(detect(project({ ...LARAVEL, 'bun.lockb': '' })).bunLock).toBe(true)
  })

  test('artisan alone is not, and neither is composer.json alone', () => {
    // `artisan` is a name anything could use, and a composer.json alone is any
    // PHP project. Guessing wrong here generates the wrong server entirely.
    const base = { 'package.json': '{}' }

    expect(detect(project({ ...base, artisan: '' })).laravel).toBe(false)
    expect(detect(project({ ...base, 'composer.json': '{}' })).laravel).toBe(false)
  })

  test('the route tree gets its own directory under resources/js', () => {
    // Not resources/js itself: a Laravel app already keeps app.js there, and a
    // route tree rooted at that directory would make it a page.
    expect(detect(project(LARAVEL)).sourceDir).toBe('resources/js')
  })

  test('keeps a tree init put at resources/js/rsc before that was the default', () => {
    // A second run must never move a tree.
    const dir = project({ ...LARAVEL, 'resources/js/rsc/app/page.tsx': 'export default () => null' })

    expect(detect(dir).sourceDir).toBe('resources/js/rsc')
  })

  test('a Laravel app that also depends on hono is still Laravel', () => {
    const found = detect(project({ ...LARAVEL, 'package.json': JSON.stringify({ dependencies: { hono: '^4.0.0' } }) }))

    expect(found.host).toBe('laravel')
  })
})

describe('what it does not touch', () => {
  test('moves the Blade vite config aside and writes one config the renderer owns', () => {
    // laravel-vite-plugin and rscKit() both own base, outDir, the input list
    // and the server origin, so they cannot share a file - and they do not
    // need to: once the renderer owns the frontend there is no @vite
    // directive for the Blade pipeline to serve. One config, kept aside
    // rather than lost, for a Blade page or two that still needs it.
    const dir = project(LARAVEL)
    const before = readFileSync(join(dir, 'vite.config.js'), 'utf-8')

    const { steps } = run(dir)

    expect(readFileSync(join(dir, 'vite.config.blade.js'), 'utf-8')).toBe(before)
    expect(readFileSync(join(dir, 'vite.config.ts'), 'utf-8')).toContain('rscKit(')
    expect(existsSync(join(dir, 'vite.rsc.config.ts'))).toBe(false)
    expect(steps.some((s) => s.kind === 'manual' && s.what === 'vite.config.blade.js')).toBe(true)
    expect(pkg(dir).devDependencies).not.toHaveProperty('laravel-vite-plugin')
  })

  test('npm run dev is the renderer, and only it', () => {
    // The stock dev and build scripts were the Blade pipeline's. One config
    // means one pipeline: the same names, doing the one thing there is now,
    // with no concurrently to run two.
    const dir = project(LARAVEL)

    run(dir)

    const scripts = pkg(dir).scripts

    expect(scripts.dev).toBe('vite')
    expect(scripts.build).toBe('vite build')
    expect(scripts.dev).not.toContain('concurrently')
    expect(pkg(dir).devDependencies).not.toHaveProperty('concurrently')
  })

  test("keeps package.json's own indentation", () => {
    // Laravel's package.json is four spaces. Written back at two, every line
    // of the app's file was in the diff beside the few init added.
    const four = project({
      ...LARAVEL,
      'package.json': JSON.stringify(JSON.parse(LARAVEL['package.json']), null, 4) + '\n',
    })
    const tabs = project({
      ...LARAVEL,
      'package.json': JSON.stringify(JSON.parse(LARAVEL['package.json']), null, '\t') + '\n',
    })

    run(four)
    run(tabs)

    const written = readFileSync(join(four, 'package.json'), 'utf-8')

    expect(written).toStartWith('{\n    "private": true,')
    expect(written).toBe(JSON.stringify(pkg(four), null, 4) + '\n')
    expect(readFileSync(join(tabs, 'package.json'), 'utf-8')).toBe(JSON.stringify(pkg(tabs), null, '\t') + '\n')
  })

  test('a package.json on one line is written at two spaces', () => {
    const dir = project(LARAVEL)

    run(dir)

    expect(readFileSync(join(dir, 'package.json'), 'utf-8')).toBe(JSON.stringify(pkg(dir), null, 2) + '\n')
  })

  test('never touches a script somebody wrote, and says where the RSC one went', () => {
    const dir = project({
      ...LARAVEL,
      'package.json': JSON.stringify({
        scripts: { dev: 'vite --host 0.0.0.0', build: 'tsc && vite build' },
      }),
    })

    const { steps } = run(dir)
    const scripts = pkg(dir).scripts

    expect(scripts.dev).toBe('vite --host 0.0.0.0')
    expect(scripts.build).toBe('tsc && vite build')
    expect(scripts['rsc:dev']).toBe('vite')
    expect(steps.some((s) => s.kind === 'manual' && s.detail?.includes('rsc:dev'))).toBe(true)
  })

  test('adds no concurrently: one pipeline needs no runner for two', () => {
    const dir = project({
      ...LARAVEL,
      'package.json': JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: {} }),
    })

    run(dir)

    expect(pkg(dir).devDependencies.concurrently).toBeUndefined()
  })

  test('leaves a concurrently already there at the version it is', () => {
    // Laravel ships it for `composer run dev`, which is not this and stays.
    const dir = project({
      ...LARAVEL,
      'package.json': JSON.stringify({
        scripts: { dev: 'vite' },
        devDependencies: { concurrently: '^9.0.1' },
      }),
    })

    run(dir)

    expect(pkg(dir).devDependencies.concurrently).toBe('^9.0.1')
  })

  test('does not rewrite a route tree that is already there', () => {
    const dir = project({ ...LARAVEL, 'resources/js/app/page.tsx': 'export default () => null' })

    const { steps } = run(dir)

    expect(readFileSync(join(dir, 'resources/js/app/page.tsx'), 'utf-8')).toBe('export default () => null')
    expect(steps.some((s) => s.kind === 'skipped' && s.what.includes('app'))).toBe(true)
  })

  test('writes .mcp.json, and adds the server to one that is already there', () => {
    const fresh = project(LARAVEL)
    run(fresh)
    expect(JSON.parse(readFileSync(join(fresh, '.mcp.json'), 'utf-8')).mcpServers['rsc-kit']).toBeDefined()

    // A project with other servers - its database, its tracker - is the one
    // most likely to want this beside them. Skipped as "already exists", the
    // server was never added anywhere it mattered.
    const theirs = project({ ...LARAVEL, '.mcp.json': '{"mcpServers":{"other":{"command":"x"}}}' })
    const { steps } = run(theirs)
    const merged = JSON.parse(readFileSync(join(theirs, '.mcp.json'), 'utf-8'))

    expect(merged.mcpServers.other).toEqual({ command: 'x' })
    expect(merged.mcpServers['rsc-kit']).toBeDefined()
    expect(steps.find((s) => s.what === '.mcp.json')?.kind).toBe('merged')

    // Already there: left alone.
    const again = run(theirs)

    expect(again.steps.find((s) => s.what === '.mcp.json')?.kind).toBe('skipped')
    expect(readFileSync(join(theirs, '.mcp.json'), 'utf-8')).toBe(JSON.stringify(merged, null, 2) + '\n')

    // Not JSON: not ours to rewrite.
    const broken = project({ ...LARAVEL, '.mcp.json': '{not json' })
    const { steps: brokenSteps } = run(broken)

    expect(readFileSync(join(broken, '.mcp.json'), 'utf-8')).toBe('{not json')
    expect(brokenSteps.find((s) => s.what === '.mcp.json')?.detail).toContain('not JSON')
  })

  test('an AGENTS.md that is already there gets a section, and keeps its own', () => {
    const dir = project({ ...LARAVEL, 'AGENTS.md': '# Ours\n\nDo the thing.\n' })
    const { steps } = run(dir)
    const agents = readFileSync(join(dir, 'AGENTS.md'), 'utf-8')

    expect(agents.startsWith('# Ours\n\nDo the thing.\n')).toBe(true)
    expect(agents).toContain('<!-- rsc-kit:start {')
    expect(agents).toContain('<!-- rsc-kit:end -->')
    expect(steps.find((s) => s.what === 'AGENTS.md')?.kind).toBe('merged')

    // Once. The markers are what a second run finds.
    const again = run(dir)

    expect(again.steps.find((s) => s.what === 'AGENTS.md')?.kind).toBe('skipped')
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf-8')).toBe(agents)
  })

  test('a project that already has pages still gets AGENTS.md and .mcp.json', () => {
    // The route tree being there used to end the whole step - and it is the
    // project with pages whose agents and editor most need to know.
    const dir = project({ ...LARAVEL, 'resources/js/app/page.tsx': 'export default () => null' })
    const { steps } = run(dir)

    expect(existsSync(join(dir, 'AGENTS.md'))).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf-8')).mcpServers['rsc-kit']).toBeDefined()
    expect(steps.some((s) => s.kind === 'skipped' && s.what.includes('app'))).toBe(true)
  })

  test('running twice changes nothing the first run wrote', () => {
    const dir = project(LARAVEL)

    run(dir)

    const after = readFileSync(join(dir, 'vite.config.ts'), 'utf-8')
    const aside = readFileSync(join(dir, 'vite.config.blade.js'), 'utf-8')
    const ignore = readFileSync(join(dir, '.gitignore'), 'utf-8')

    const { steps } = run(dir)

    // The second run finds a config with rscKit() in it and no
    // laravel-vite-plugin: nothing to move, nothing to write, and the one
    // moved aside is not moved again over itself.
    expect(readFileSync(join(dir, 'vite.config.ts'), 'utf-8')).toBe(after)
    expect(readFileSync(join(dir, 'vite.config.blade.js'), 'utf-8')).toBe(aside)
    expect(readFileSync(join(dir, '.gitignore'), 'utf-8')).toBe(ignore)
    expect(steps.some((s) => s.kind === 'wrote' && s.what === 'vite.config.ts')).toBe(false)
  })
})

describe('versions', () => {
  test('reports a dependency too old to build with, rather than upgrading it', () => {
    // Every Laravel application ships a Vite, and none of them ship the one
    // the engine needs. Left silently, the install ends in a build failing on
    // a plugin API that does not exist yet — an error naming neither Vite nor
    // this package.
    const { steps } = run(project(LARAVEL))

    const reported = steps.find((s) => s.kind === 'manual' && s.what.includes('cannot build'))

    expect(reported?.detail).toContain('vite ^7.0.4')
    expect(pkg(project(LARAVEL)).devDependencies.vite).toBe('^7.0.4')
  })

  test('says nothing about a version that is new enough', () => {
    const dir = project({
      ...LARAVEL,
      'package.json': JSON.stringify({ devDependencies: { vite: '^8.2.0' } }),
    })

    const { steps } = run(dir)

    expect(steps.some((s) => s.what.includes('cannot build'))).toBe(false)
  })

  test('leaves a spec it cannot read a version out of', () => {
    // file:, workspace:*, a git url — all mean someone decided deliberately.
    const dir = project({
      ...LARAVEL,
      'package.json': JSON.stringify({ devDependencies: { vite: 'workspace:*' } }),
    })

    const { steps } = run(dir)

    expect(steps.some((s) => s.what.includes('cannot build'))).toBe(false)
    expect(pkg(dir).devDependencies.vite).toBe('workspace:*')
  })
})

describe('the files the build writes', () => {
  test('ignores the hot file, which is the worst one to commit', () => {
    // It names a dev server on the machine that wrote it. Committed, every
    // other machine follows it to a port with nothing listening.
    const dir = project(LARAVEL)

    run(dir)

    const ignored = readFileSync(join(dir, '.gitignore'), 'utf-8')

    expect(ignored).toContain('public/rsc-hot')
    expect(ignored).toContain('bootstrap/rsc/vite')
    expect(ignored).toContain('.rsc-kit/')
    // Written by rsc:host-manifest at every dev start and build.
    expect(ignored.split('\n')).toContain('rsc-host.json')
  })

  test('writes a tsconfig where there is none, and never over one', () => {
    const dir = project(LARAVEL)

    run(dir)

    expect(JSON.parse(readFileSync(join(dir, 'tsconfig.json'), 'utf-8')).include).toContain('resources/js/**/*')

    // One that is theirs, with no include: the entry is added as a list of
    // its own, and everything they wrote stays.
    writeFileSync(join(dir, 'tsconfig.json'), '{"mine":true}')
    run(dir)

    const edited = readFileSync(join(dir, 'tsconfig.json'), 'utf-8')

    expect(edited).toContain('"mine":true')
    expect(JSON.parse(edited).include).toEqual(['**/*', '.rsc-kit/**/*'])
  })

  test('adds the include to an existing tsconfig without reprinting it', () => {
    const dir = project(LARAVEL)

    // With a comment in it, which is legal here and which reprinting the file
    // would eat — the reason this is reported rather than merged.
    writeFileSync(join(dir, 'tsconfig.json'), '{\n  // mine\n  "include": ["src/**/*"]\n}\n')

    const step = run(dir).steps.find((s) => s.what === 'tsconfig.json')
    const edited = readFileSync(join(dir, 'tsconfig.json'), 'utf-8')

    // Edited as text, so the comment and the formatting survive and the
    // entry sits in the list that was there.
    expect(step?.kind).toBe('merged')
    expect(edited).toContain('// mine')
    expect(edited).toContain('".rsc-kit/**/*", "src/**/*"')
    expect(run(dir).steps.find((s) => s.what === 'tsconfig.json')?.kind).toBe('skipped')
  })

  test('and says nothing when it already covers them', () => {
    const dir = project(LARAVEL)

    writeFileSync(join(dir, 'tsconfig.json'), '{"include":["src/**/*",".rsc-kit/**/*"]}')

    expect(run(dir).steps.find((s) => s.what === 'tsconfig.json')?.kind).toBe('skipped')
  })
})

describe('a tsconfig with comments and globs', () => {
  test('is read as written: a glob is not a comment', () => {
    // ".rsc-kit/**/*" holds "/*", which a naive comment stripper read as a
    // comment opening - and then reported the file this tool wrote as
    // missing the entry it wrote.
    const dir = project({
      ...LARAVEL,
      'tsconfig.json':
        '{\n  // the editor\n  "compilerOptions": { /* none */ },\n  "include": ["resources/js/**/*", ".rsc-kit/**/*"]\n}\n',
    })

    const { steps } = run(dir)
    const step = steps.find((s) => s.what === 'tsconfig.json')

    expect(step?.kind).toBe('skipped')
  })
})

describe('a project that has never had a package.json', () => {
  // A Go service adding a frontend is not a JavaScript project yet. init
  // refused it - "No package.json here" - and pointed at create, which
  // would make a new directory beside the service instead of adding to it.
  const GO_ONLY = {
    'go.mod': 'module example.com/app\n\ngo 1.23\n',
    'main.go': 'package main\n\nfunc main() {}\n',
  }

  test('gets its first one, with the dependencies and scripts in it', () => {
    const dir = project(GO_ONLY)
    const found = detect(dir)

    expect(found.createdPackageJson).toBe(true)
    expect(found.go).toBe(true)

    const { steps } = run(dir, { host: 'bun', backend: 'http://127.0.0.1:8080' })
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8'))

    expect(pkg.private).toBe(true)
    expect(pkg.type).toBe('module')
    expect(pkg.name).toMatch(/^[a-z0-9._-]+$/)
    expect(Object.keys(pkg.dependencies ?? {})).toContain('@rsc-kit/core')
    expect(Object.keys(pkg.scripts ?? {})).toContain('build')
    expect(steps[0]).toMatchObject({ kind: 'wrote', what: 'package.json' })

    // The backend is still wired: the reason there is a go.mod at all.
    expect(readFileSync(join(dir, '.env'), 'utf-8')).toContain('RSC_BACKEND=http://127.0.0.1:8080\n')
  })

  test('a second run finds the one the first wrote and leaves it', () => {
    const dir = project(GO_ONLY)

    run(dir, { host: 'bun', backend: 'http://127.0.0.1:8080' })

    expect(detect(dir).createdPackageJson).toBe(false)
  })

  test('the markers that say a directory is already a project', () => {
    expect(projectMarker(project({ 'go.mod': 'module x\n' }))).toBe('go.mod')
    expect(projectMarker(project({ 'Cargo.toml': '[package]\n' }))).toBe('Cargo.toml')
    expect(projectMarker(project({ 'pyproject.toml': '[project]\n' }))).toBe('pyproject.toml')
    // An empty directory is a new app, which is create's job.
    expect(projectMarker(project({ 'notes.txt': 'hello' }))).toBeNull()
  })
})

describe('a Go backend', () => {
  const GO = {
    'go.mod': 'module example.com/app\n\ngo 1.23\n',
    'main.go': 'package main\n\nfunc main() {}\n',
    'package.json': '{"private":true,"type":"module"}',
  }

  test('go.mod means a backend, and the two lines that wire it are written with a secret', () => {
    const dir = project(GO)
    const found = detect(dir)

    expect(found.go).toBe(true)

    const { steps } = run(dir, { host: 'bun', backend: 'http://127.0.0.1:8080' })
    const env = readFileSync(join(dir, '.env'), 'utf-8')

    expect(env).toContain('RSC_BACKEND=http://127.0.0.1:8080\n')
    expect(env).toMatch(/^RSC_HOST_CALL_SECRET=[A-Za-z0-9_-]{40,}$/m)
    expect(env).toMatch(/^RSC_SIGNING_SECRET=[A-Za-z0-9_-]{40,}$/m)
    // Two keys for two jobs: never the same value.
    expect(/^RSC_SIGNING_SECRET=(.+)$/m.exec(env)![1]).not.toBe(/^RSC_HOST_CALL_SECRET=(.+)$/m.exec(env)![1])
    expect(readFileSync(join(dir, '.env.example'), 'utf-8')).toContain('RSC_HOST_CALL_SECRET=\n')
    expect(readFileSync(join(dir, '.env.example'), 'utf-8')).toContain('RSC_SIGNING_SECRET=\n')

    // The Go side is printed, never written into someone's module.
    const manual = steps.find((s) => s.kind === 'manual' && s.what === 'backend')
    expect(manual?.detail).toContain('go get github.com/rsc-kit/go')
    expect(existsSync(join(dir, 'rsc.go'))).toBe(false)

    // And the secret stays out of git.
    const ignore = readFileSync(join(dir, '.gitignore'), 'utf-8').split('\n')
    expect(ignore).toContain('.env')
    expect(ignore).toContain('!.env.example')
    expect(ignore).toContain('rsc-host.json')
  })

  test('a second run keeps the secret the backend was given', () => {
    const dir = project(GO)

    run(dir, { host: 'bun', backend: 'http://127.0.0.1:8080' })
    const first = readFileSync(join(dir, '.env'), 'utf-8')

    const { steps } = run(dir, { host: 'bun', backend: 'http://127.0.0.1:8080' })

    // Regenerated, every host call would answer 403 - the application
    // refusing its own data.
    expect(readFileSync(join(dir, '.env'), 'utf-8')).toBe(first)
    expect(steps.some((s) => s.kind === 'skipped' && s.what === '.env')).toBe(true)
  })

  test('a .env that is already there gets the two lines added, and keeps its own', () => {
    // A Go project has a .env of its own before this runs - the database,
    // the port. Skipped as "already exists", the backend lines it needed were
    // a note to the reader; added to it, they are there.
    const dir = project({ ...GO, '.env': 'DATABASE_URL=postgres://x\nPORT=8080\n' })
    const { steps } = run(dir, { host: 'bun', backend: 'http://127.0.0.1:8080' })
    const env = readFileSync(join(dir, '.env'), 'utf-8')

    expect(env).toContain('DATABASE_URL=postgres://x')
    expect(env).toMatch(/^RSC_BACKEND=http:\/\/127\.0\.0\.1:8080$/m)
    expect(env).toMatch(/^RSC_HOST_CALL_SECRET=[A-Za-z0-9_-]{20,}$/m)
    expect(env).toMatch(/^RSC_SIGNING_SECRET=[A-Za-z0-9_-]{20,}$/m)
    expect(steps.find((s) => s.what === '.env')?.kind).toBe('merged')

    // A backend already named is left as named; only what is missing goes in.
    const partial = project({ ...GO, '.env': 'RSC_BACKEND=http://backend:9000\n' })

    run(partial, { host: 'bun', backend: 'http://127.0.0.1:8080' })

    const kept = readFileSync(join(partial, '.env'), 'utf-8')

    expect(kept).toContain('RSC_BACKEND=http://backend:9000')
    expect(kept).not.toContain('127.0.0.1:8080')
    expect(kept).toMatch(/^RSC_HOST_CALL_SECRET=/m)
    expect(kept).toMatch(/^RSC_SIGNING_SECRET=/m)

    // One that is already set is never regenerated: open tabs hold names it signed.
    const signed = project({ ...GO, '.env': 'RSC_SIGNING_SECRET=keep-me\n' })

    run(signed, { host: 'bun', backend: 'http://127.0.0.1:8080' })
    expect(readFileSync(join(signed, '.env'), 'utf-8').match(/^RSC_SIGNING_SECRET=/gm)?.length).toBe(1)
    expect(readFileSync(join(signed, '.env'), 'utf-8')).toContain('RSC_SIGNING_SECRET=keep-me')
  })

  test('without a backend nothing about .env is touched', () => {
    const dir = project({ 'package.json': '{"private":true,"type":"module"}' })

    run(dir, { host: 'bun', backend: undefined })

    expect(existsSync(join(dir, '.env'))).toBe(false)
    expect(readFileSync(join(dir, '.gitignore'), 'utf-8')).not.toContain('.env')
    // Nothing writes a host manifest without a backend.
    expect(readFileSync(join(dir, '.gitignore'), 'utf-8')).not.toContain('rsc-host.json')
  })
})

describe("a Laravel app's own stylesheet", () => {
  const APP_CSS = "@import 'tailwindcss';\n\n@custom-variant dark (&:is(.dark *));\n\n:root { --background: white; }\n"

  test("styles.css imports resources/css/app.css, where the theme and shadcn's init are", () => {
    // Started over beside it, the theme was in a file nothing loaded: no
    // colours and no dark mode, and nothing said why.
    const dir = project({ ...LARAVEL, 'resources/css/app.css': APP_CSS })

    run(dir, { tailwind: true })

    const styles = readFileSync(join(dir, 'resources/js/app/styles.css'), 'utf-8')

    expect(styles).toContain("@import '../../css/app.css';")
    // Tailwind arrives through app.css: twice would be two copies of it.
    expect(styles).not.toContain("@import 'tailwindcss'")
    expect(styles).toContain("@source '../';")
    expect(readFileSync(join(dir, 'resources/css/app.css'), 'utf-8')).toBe(APP_CSS)
  })

  test('starts its own when there is none, or it is not a Tailwind stylesheet', () => {
    for (const files of [LARAVEL, { ...LARAVEL, 'resources/css/app.css': 'body { margin: 0 }\n' }]) {
      const dir = project(files)

      run(dir, { tailwind: true })

      const styles = readFileSync(join(dir, 'resources/js/app/styles.css'), 'utf-8')

      expect(styles).toContain("@import 'tailwindcss';")
      expect(styles).not.toContain('app.css')
    }
  })
})

describe('oxlint, when asked for', () => {
  test('writes its config and lints the source directory - resources/js in Laravel, not src', () => {
    const dir = project(LARAVEL)

    run(dir, { lint: true })

    const config = JSON.parse(readFileSync(join(dir, '.oxlintrc.json'), 'utf-8'))
    const { scripts, devDependencies } = pkg(dir)

    expect(config.ignorePatterns).toContain('resources/js/server-actions/**')
    expect(scripts.lint).toBe('oxlint resources/js --type-aware --fix')
    expect(scripts['lint:check']).toBe('oxlint resources/js --type-aware --deny-warnings')
    expect(devDependencies.oxlint).toBeDefined()
    expect(devDependencies['oxlint-tsgolint']).toBeDefined()
  })

  test('leaves a config already there alone, and adds nothing when not asked', () => {
    const mine = '{ "rules": {} }\n'
    const dir = project({ ...LARAVEL, '.oxlintrc.json': mine })

    run(dir, { lint: true })
    expect(readFileSync(join(dir, '.oxlintrc.json'), 'utf-8')).toBe(mine)

    const without = project(LARAVEL)

    run(without, { lint: false })
    expect(existsSync(join(without, '.oxlintrc.json'))).toBe(false)
    expect(pkg(without).devDependencies.oxlint).toBeUndefined()
    expect(pkg(without).scripts.lint).toBeUndefined()
  })
})
