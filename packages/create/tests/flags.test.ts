import { describe, expect, test } from 'bun:test'
import { win32 } from 'node:path'
import { assertInsideCwd, assertSourceDir, parseArgs } from '../src/options'
import { gitignore } from '../src/templates'

describe('flags that are wrong are said to be', () => {
  test('a misspelt flag stops the run rather than being skipped', () => {
    expect(() => parseArgs(['app', '--no-instal'])).toThrow(/Unknown option --no-instal/)
    expect(() => parseArgs(['app', '--hots=node'])).toThrow(/Unknown option --hots=node/)
  })

  test('a compiler that is not one is refused', () => {
    expect(() => parseArgs(['app', '--compiler=foo'])).toThrow(/--compiler must be/)
    expect(parseArgs(['app', '--compiler=babel']).compiler).toBe('babel')
  })

  test('a value after a space is read like one after =', () => {
    expect(parseArgs(['app', '--host', 'node', '--backend', 'http://x', '--compiler', 'oxc'])).toEqual({
      dir: 'app',
      host: 'node',
      backend: 'http://x',
      compiler: 'oxc',
    })
  })

  test('a flag left without its value is not dropped in silence', () => {
    expect(() => parseArgs(['app', '--host'])).toThrow(/Unknown option --host/)
  })
})

describe('the source directory stays inside the app', () => {
  test('a plain or nested directory is taken, tidied', () => {
    expect(assertSourceDir('lib')).toBe('lib')
    expect(assertSourceDir('./app/src/')).toBe('app/src')
  })

  test('one that leaves the app, or would break a string literal, is refused', () => {
    for (const bad of ['../escaped', 'a/../../b', '/abs', "it's", 'a b', '']) {
      expect(() => assertSourceDir(bad)).toThrow(/--source-dir must be/)
    }
  })

  test('the generated actions are ignored where they are written', () => {
    expect(gitignore({ host: 'bun', sourceDir: 'lib' })).toContain('lib/server-actions/\n')
    expect(gitignore({ host: 'bun' })).toContain('src/server-actions/\n')
  })
})

describe('below the current directory, by the platform\'s rules', () => {
  test('a directory below is allowed and one beside is not', () => {
    expect(() => assertInsideCwd('/work/here/app', '/work/here')).not.toThrow()
    expect(() => assertInsideCwd('/work/here', '/work/here')).not.toThrow()
    expect(() => assertInsideCwd('/work/hereafter', '/work/here')).toThrow(/outside the current directory/)
    expect(() => assertInsideCwd('/work', '/work/here')).toThrow(/outside the current directory/)
  })

  test('the separator is not assumed', () => {
    const below = win32.relative('C:\\Users\\me\\code', 'C:\\Users\\me\\code\\my-app')

    expect(below).toBe('my-app')
    expect(win32.basename('C:\\Users\\me\\code\\my-app')).toBe('my-app')
  })
})
