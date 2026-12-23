/**
 * AGENTS.md's rsc-kit section after an upgrade: written by the app's own
 * rsc-kit, only forward, and only when that rsc-kit is this version.
 */
import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refreshAgents } from '../../src/agentsRules'

const made: string[] = []

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** An app with an AGENTS.md, and an rsc-kit whose create-rsc-kit only it can resolve. */
function app(agents: string | null, installed?: string): string {
  const root = mkdtempSync(join(tmpdir(), 'agents-rules-'))

  made.push(root)
  writeFileSync(join(root, 'package.json'), '{}')
  if (agents !== null) writeFileSync(join(root, 'AGENTS.md'), agents)

  if (installed) {
    const cli = join(root, 'node_modules/rsc-kit')
    const create = join(cli, 'node_modules/create-rsc-kit')

    mkdirSync(create, { recursive: true })
    writeFileSync(join(cli, 'package.json'), JSON.stringify({ name: 'rsc-kit', version: installed }))
    writeFileSync(
      join(create, 'package.json'),
      JSON.stringify({ name: 'create-rsc-kit', type: 'module', exports: { './agents': { default: './agents.js' } } }),
    )
    writeFileSync(
      join(create, 'agents.js'),
      `import { writeFileSync } from 'node:fs'
export function updateAgents(dir) { writeFileSync(dir + '/AGENTS.md', 'rewritten'); return { kind: 'updated' } }\n`,
    )
  }

  return root
}

const section = (version?: string) =>
  `mine\n<!-- rsc-kit:start ${version ? JSON.stringify({ version, host: 'bun', sourceDir: 'src' }) : ''} -->\nrules\n<!-- rsc-kit:end -->\n`
const read = (root: string) => readFileSync(join(root, 'AGENTS.md'), 'utf-8')

test('a section from an earlier version is rewritten by the installed rsc-kit', async () => {
  // 0.9 before 0.10: compared as text it is the later one.
  const root = app(section('0.9.0'), '0.10.0')

  expect(await refreshAgents(root, '0.10.0')).toContain("updated from rsc-kit 0.9.0's rules to 0.10.0's")
  expect(read(root)).toBe('rewritten')
})

test('a section at this version, or from a later one, is left alone', async () => {
  for (const version of ['0.10.0', '0.11.0']) {
    const root = app(section(version), '0.10.0')

    expect(await refreshAgents(root, '0.10.0')).toBeUndefined()
    expect(read(root)).toBe(section(version))
  }
})

test('with no rsc-kit at this version it says what to run, and writes nothing', async () => {
  for (const installed of [undefined, '0.9.0']) {
    const root = app(section('0.9.0'), installed)

    expect(await refreshAgents(root, '0.10.0')).toContain('bunx rsc-kit agents')
    expect(read(root)).toBe(section('0.9.0'))
  }
})

test('a section with no stamp needs its options said, so it is only named', async () => {
  const root = app(section(), '0.10.0')

  expect(await refreshAgents(root, '0.10.0')).toContain('an earlier rsc-kit')
  expect(read(root)).toBe(section())
})

test('no file, and a file without the section, are not its business', async () => {
  expect(await refreshAgents(app(null, '0.10.0'), '0.10.0')).toBeUndefined()
  expect(await refreshAgents(app('my rules', '0.10.0'), '0.10.0')).toBeUndefined()
})
