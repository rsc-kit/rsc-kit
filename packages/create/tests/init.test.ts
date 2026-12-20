/**
 * Adding rsc-kit to a project that already exists.
 *
 * Every test here is about restraint. init writes into someone's working
 * project, and the failures that matter are not crashes — they are a vite
 * config quietly replaced, a `dev` script repointed at something else, a
 * .gitignore rewritten. So most of these assert what it left alone.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { detect, initialise } from '../src/init'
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

/** A Vite app that already exists, as far as init cares. */
const VITE = {
  'package.json': JSON.stringify({
    private: true,
    type: 'module',
    scripts: { dev: 'vite', build: 'vite build' },
    devDependencies: { vite: '^7.0.4' },
  }),
  'vite.config.js': "import react from '@vitejs/plugin-react'\nexport default {}",
  '.gitignore': '/node_modules\n',
}

const options = (dir: string, over: Partial<Options> = {}): Options => ({
  dir,
  name: 'app',
  host: 'bun',
  compiler: 'none',
  tailwind: false,
  lint: false,
  sourceDir: 'src',
  install: false,
  git: false,
  core: '^0.1.0',
  ...over,
})

const run = (dir: string, over: Partial<Options> = {}) => {
  const found = detect(dir)

  return { found, steps: initialise(options(dir, { host: found.host ?? 'bun', ...over }), found, dir) }
}

const pkg = (dir: string) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8'))

describe('detection', () => {
  test('the route tree goes under src when there is one', () => {
    expect(detect(project({ ...VITE, 'src/main.tsx': '' })).sourceDir).toBe('src')
    expect(detect(project(VITE)).sourceDir).toBeNull()
  })

  test("Node's types and not Bun's mean a Node app", () => {
    const node = JSON.stringify({ devDependencies: { '@types/node': '^24.0.0' } })

    expect(detect(project({ 'package.json': node })).host).toBe('node')
    expect(detect(project({ 'package.json': '{}' })).host).toBe('bun')
  })
})

describe('what it does not touch', () => {
  test('leaves a vite config that is already there, and prints the edit', () => {
    const dir = project(VITE)
    const before = readFileSync(join(dir, 'vite.config.js'), 'utf-8')

    const { steps } = run(dir)

    expect(readFileSync(join(dir, 'vite.config.js'), 'utf-8')).toBe(before)
    expect(existsSync(join(dir, 'vite.config.ts'))).toBe(false)
    expect(steps.some((s) => s.kind === 'manual' && s.what === 'vite.config.js')).toBe(true)
  })

  test('writes a vite config where there is none', () => {
    const { 'vite.config.js': _, ...rest } = VITE
    const dir = project(rest)

    run(dir)

    expect(readFileSync(join(dir, 'vite.config.ts'), 'utf-8')).toContain('rscKit(')
  })

  test("keeps package.json's own indentation", () => {
    // A package.json at four spaces, written back at two, put every line
    // of the app's file was in the diff beside the few init added.
    const four = project({
      ...VITE,
      'package.json': JSON.stringify(JSON.parse(VITE['package.json']), null, 4) + '\n',
    })
    const tabs = project({
      ...VITE,
      'package.json': JSON.stringify(JSON.parse(VITE['package.json']), null, '\t') + '\n',
    })

    run(four)
    run(tabs)

    const written = readFileSync(join(four, 'package.json'), 'utf-8')

    expect(written).toStartWith('{\n    "private": true,')
    expect(written).toBe(JSON.stringify(pkg(four), null, 4) + '\n')
    expect(readFileSync(join(tabs, 'package.json'), 'utf-8')).toBe(JSON.stringify(pkg(tabs), null, '\t') + '\n')
  })

  test('a package.json on one line is written at two spaces', () => {
    const dir = project(VITE)

    run(dir)

    expect(readFileSync(join(dir, 'package.json'), 'utf-8')).toBe(JSON.stringify(pkg(dir), null, 2) + '\n')
  })

  test('never touches a script somebody wrote, and says where the RSC one went', () => {
    const dir = project({
      ...VITE,
      'package.json': JSON.stringify({
        scripts: { dev: 'vite --host 0.0.0.0', build: 'tsc && vite build' },
      }),
    })

    const { steps } = run(dir)
    const scripts = pkg(dir).scripts

    expect(scripts.dev).toBe('vite --host 0.0.0.0')
    expect(scripts.build).toBe('tsc && vite build')
    expect(scripts['rsc:dev']).toBe('bun --bun vite')
    expect(steps.some((s) => s.kind === 'manual' && s.detail?.includes('rsc:dev'))).toBe(true)
  })

  test('leaves a concurrently already there at the version it is', () => {
    const dir = project({
      ...VITE,
      'package.json': JSON.stringify({
        scripts: { dev: 'vite' },
        devDependencies: { concurrently: '^9.0.1' },
      }),
    })

    run(dir)

    expect(pkg(dir).devDependencies.concurrently).toBe('^9.0.1')
  })

  test('does not rewrite a route tree that is already there', () => {
    const dir = project({ ...VITE, 'src/app/page.tsx': 'export default () => null' })

    const { steps } = run(dir)

    expect(readFileSync(join(dir, 'src/app/page.tsx'), 'utf-8')).toBe('export default () => null')
    expect(steps.some((s) => s.kind === 'skipped' && s.what.includes('app'))).toBe(true)
  })

  test('writes .mcp.json, and adds the server to one that is already there', () => {
    const fresh = project(VITE)
    run(fresh)
    expect(JSON.parse(readFileSync(join(fresh, '.mcp.json'), 'utf-8')).mcpServers['rsc-kit']).toBeDefined()

    // A project with other servers - its database, its tracker - is the one
    // most likely to want this beside them. Skipped as "already exists", the
    // server was never added anywhere it mattered.
    const theirs = project({ ...VITE, '.mcp.json': '{"mcpServers":{"other":{"command":"x"}}}' })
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
    const broken = project({ ...VITE, '.mcp.json': '{not json' })
    const { steps: brokenSteps } = run(broken)

    expect(readFileSync(join(broken, '.mcp.json'), 'utf-8')).toBe('{not json')
    expect(brokenSteps.find((s) => s.what === '.mcp.json')?.detail).toContain('not JSON')
  })

  test('an AGENTS.md that is already there gets a section, and keeps its own', () => {
    const dir = project({ ...VITE, 'AGENTS.md': '# Ours\n\nDo the thing.\n' })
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
    const dir = project({ ...VITE, 'src/app/page.tsx': 'export default () => null' })
    const { steps } = run(dir)

    expect(existsSync(join(dir, 'AGENTS.md'))).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf-8')).mcpServers['rsc-kit']).toBeDefined()
    expect(steps.some((s) => s.kind === 'skipped' && s.what.includes('app'))).toBe(true)
  })

  test('running twice changes nothing the first run wrote', () => {
    const dir = project(VITE)

    run(dir)

    const config = readFileSync(join(dir, 'vite.config.js'), 'utf-8')
    const ignore = readFileSync(join(dir, '.gitignore'), 'utf-8')
    const agents = readFileSync(join(dir, 'AGENTS.md'), 'utf-8')

    const { steps } = run(dir)

    expect(readFileSync(join(dir, 'vite.config.js'), 'utf-8')).toBe(config)
    expect(readFileSync(join(dir, '.gitignore'), 'utf-8')).toBe(ignore)
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf-8')).toBe(agents)
    expect(steps.some((s) => s.kind === 'wrote')).toBe(false)
  })
})

describe('versions', () => {
  test('reports a dependency too old to build with, rather than upgrading it', () => {
    // An app on an older Vite major. Left silently, the install ends in a build failing on
    // a plugin API that does not exist yet — an error naming neither Vite nor
    // this package.
    const { steps } = run(project(VITE))

    const reported = steps.find((s) => s.kind === 'manual' && s.what.includes('cannot build'))

    expect(reported?.detail).toContain('vite ^7.0.4')
    expect(pkg(project(VITE)).devDependencies.vite).toBe('^7.0.4')
  })

  test('says nothing about a version that is new enough', () => {
    const dir = project({
      ...VITE,
      'package.json': JSON.stringify({ devDependencies: { vite: '^8.2.0' } }),
    })

    const { steps } = run(dir)

    expect(steps.some((s) => s.what.includes('cannot build'))).toBe(false)
  })

  test('leaves a spec it cannot read a version out of', () => {
    // file:, workspace:*, a git url — all mean someone decided deliberately.
    const dir = project({
      ...VITE,
      'package.json': JSON.stringify({ devDependencies: { vite: 'workspace:*' } }),
    })

    const { steps } = run(dir)

    expect(steps.some((s) => s.what.includes('cannot build'))).toBe(false)
    expect(pkg(dir).devDependencies.vite).toBe('workspace:*')
  })
})

describe('the files the build writes', () => {
  test('ignores what the build writes', () => {
    const dir = project(VITE)

    run(dir)

    const ignored = readFileSync(join(dir, '.gitignore'), 'utf-8').split('\n')

    expect(ignored).toContain('.rsc-kit/')
    expect(ignored).toContain('.output')
    expect(ignored).toContain('/node_modules')
  })

  test('writes a tsconfig where there is none, and never over one', () => {
    const dir = project(VITE)

    run(dir)

    expect(JSON.parse(readFileSync(join(dir, 'tsconfig.json'), 'utf-8')).include).toContain('src/**/*')

    // One that is theirs, with no include: the entry is added as a list of
    // its own, and everything they wrote stays.
    writeFileSync(join(dir, 'tsconfig.json'), '{"mine":true}')
    run(dir)

    const edited = readFileSync(join(dir, 'tsconfig.json'), 'utf-8')

    expect(edited).toContain('"mine":true')
    expect(JSON.parse(edited).include).toEqual(['**/*', '.rsc-kit/**/*'])
  })

  test('adds the include to an existing tsconfig without reprinting it', () => {
    const dir = project(VITE)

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
    const dir = project(VITE)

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
      ...VITE,
      'tsconfig.json':
        '{\n  // the editor\n  "compilerOptions": { /* none */ },\n  "include": ["src/**/*", ".rsc-kit/**/*"]\n}\n',
    })

    const { steps } = run(dir)
    const step = steps.find((s) => s.what === 'tsconfig.json')

    expect(step?.kind).toBe('skipped')
  })
})

describe('oxlint, when asked for', () => {
  test('writes its config and lints the source directory', () => {
    const dir = project(VITE)

    run(dir, { lint: true })

    const config = JSON.parse(readFileSync(join(dir, '.oxlintrc.json'), 'utf-8'))
    const { scripts, devDependencies } = pkg(dir)

    expect(config.ignorePatterns).toContain('.rsc-kit')
    expect(scripts.lint).toBe('oxlint src --type-aware --fix')
    expect(scripts['lint:check']).toBe('oxlint src --type-aware --deny-warnings')
    expect(devDependencies.oxlint).toBeDefined()
    expect(devDependencies['oxlint-tsgolint']).toBeDefined()
  })

  test('leaves a config already there alone, and adds nothing when not asked', () => {
    const mine = '{ "rules": {} }\n'
    const dir = project({ ...VITE, '.oxlintrc.json': mine })

    run(dir, { lint: true })
    expect(readFileSync(join(dir, '.oxlintrc.json'), 'utf-8')).toBe(mine)

    const without = project(VITE)

    run(without, { lint: false })
    expect(existsSync(join(without, '.oxlintrc.json'))).toBe(false)
    expect(pkg(without).devDependencies.oxlint).toBeUndefined()
    expect(pkg(without).scripts.lint).toBeUndefined()
  })
})
