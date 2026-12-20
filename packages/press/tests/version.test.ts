// A plugin says which press it was written for, and a panel refuses to start
// with one the installed press is not: press carries its own version, and
// reads a range as npm does - without a dependency, the same on Node and Bun.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { definePanel } from '../src/admin/panel'
import { version } from '../src/index'
import { definePlugin, supported } from '../src/plugin'
import { isRange, satisfies } from '../src/range'
import { theme } from './theme'

describe("press's version", () => {
  test('is the one package.json has, which scripts/versions.mjs writes into both', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, '..', 'package.json'), 'utf8')) as { version: string }

    expect(version).toBe(pkg.version)
  })
})

describe('a range', () => {
  const cases: [string, string, boolean][] = [
    // Exact, and partial.
    ['0.65.2', '0.65.2', true],
    ['0.65.3', '0.65.2', false],
    ['0.65.9', '0.65', true],
    ['0.66.0', '0.65', false],
    ['0.99.0', '0', true],
    ['1.0.0', '0', false],
    ['0.65.0', '=0.65.0', true],
    ['0.65.0', 'v0.65.0', true],
    ['0.65.4', '0.65.x', true],
    // A 0.x caret holds the minor, a 0.0.x caret the patch, as npm's does.
    ['0.65.0', '^0.65.0', true],
    ['0.65.7', '^0.65.0', true],
    ['0.66.0', '^0.65.0', false],
    ['0.64.9', '^0.65.0', false],
    ['0.65.0', '^0.65', true],
    ['0.66.0', '^0.65', false],
    ['0.0.3', '^0.0.3', true],
    ['0.0.4', '^0.0.3', false],
    ['0.0.9', '^0.0', true],
    ['0.1.0', '^0.0', false],
    ['1.9.9', '^1.2.3', true],
    ['2.0.0', '^1.2.3', false],
    ['1.2.2', '^1.2.3', false],
    ['1.0.0', '^1', true],
    // A tilde holds the minor.
    ['0.65.4', '~0.65.1', true],
    ['0.65.0', '~0.65.1', false],
    ['0.66.0', '~0.65.1', false],
    ['1.2.9', '~1.2', true],
    ['1.9.0', '~1', true],
    ['2.0.0', '~1', false],
    // Comparators, alone and together.
    ['0.65.0', '>=0.65.0', true],
    ['0.64.9', '>=0.65.0', false],
    ['0.65.0', '>= 0.65', true],
    ['0.65.1', '>0.65.0', true],
    ['0.65.9', '>0.65', false],
    ['0.66.0', '>0.65', true],
    ['0.69.9', '>=0.65.0 <0.70.0', true],
    ['0.70.0', '>=0.65.0 <0.70.0', false],
    ['0.70.5', '<=0.70', true],
    ['0.71.0', '<=0.70', false],
    // Alternatives.
    ['1.4.0', '^0.65 || ^1', true],
    ['0.65.3', '^0.65 || ^1', true],
    ['0.66.0', '^0.65 || ^1', false],
    ['3.1.4', '*', true],
    // A prerelease is below its release, and in a range only where its release is too.
    ['0.66.0-rc.1', '^0.66', false],
    ['0.66.0-rc.1', '>=0.65.0', true],
    ['0.66.0-rc.1', '^0.65', false],
    ['0.66.0-rc.1', '<0.66.0', false],
    ['0.66.0-rc.1', '<0.67', true],
  ]

  for (const [running, range, expected] of cases) {
    test(`${running} ${expected ? 'is' : 'is not'} in ${range}`, () => {
      expect(satisfies(running, range)).toBe(expected)
    })
  }

  test('that does not read as one is said to be none, rather than answered either way', () => {
    for (const range of ['', 'latest', '^', '0.65.x.1', 'abc || ^1', '^0.65 ||', '>=0.65.0-rc.1', '~>1.2', '^*'])
      expect(isRange(range)).toBe(false)
    expect(() => satisfies('0.65.0', 'latest')).toThrow('"latest" is not a range')
    expect(() => satisfies('next', '^0.65')).toThrow('"next" is not a version')
  })
})

describe("a plugin's press", () => {
  test('in range, or unsaid, starts the panel', () => {
    expect(() =>
      definePanel({
        theme,
        path: '/v1',
        resources: [],
        plugins: [definePlugin({ name: 'any' }), definePlugin({ name: 'this', press: `^${version}` })],
      }),
    ).not.toThrow()
  })

  test('out of range refuses to start it, naming the plugin, the range and the press installed', () => {
    expect(() =>
      definePanel({ theme, path: '/v2', resources: [], plugins: [definePlugin({ name: 'reports', press: '^99.1' })] }),
    ).toThrow(`[press] reports needs press ^99.1; this is ${version}`)
    expect(() => supported({ name: 'reports', press: '^0.65' }, '0.66.1')).toThrow(
      '[press] reports needs press ^0.65; this is 0.66.1',
    )
    expect(() => supported({ name: 'reports', press: '^0.65' }, '0.65.4')).not.toThrow()
  })

  test('that is not a range is its own refusal', () => {
    expect(() =>
      definePanel({ theme, path: '/v3', resources: [], plugins: [definePlugin({ name: 'reports', press: 'latest' })] }),
    ).toThrow('[press] the plugin reports says it needs press "latest", which is not a range press reads')
  })
})
