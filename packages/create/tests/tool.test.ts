// How the scaffold starts npm. On Windows npm is npm.cmd, which a spawn
// without a shell neither finds nor - since Node 20.12.2 - runs, so every
// install there "did not install" with nothing to say why.

import { describe, expect, test } from 'bun:test'
import { toolSpawn } from '../src/tool'

describe('starting a package manager', () => {
  test('npm and npx go through the shell on Windows', () => {
    expect(toolSpawn('npm', ['install'], 'win32')).toEqual({ command: 'npm', args: ['install'], shell: true })
    expect(toolSpawn('npx', ['--yes', 'shadcn@latest', 'init', '--defaults', '--yes'], 'win32').shell).toBe(true)
  })

  test('and nowhere else, nor anything that is a real executable there', () => {
    expect(toolSpawn('npm', ['install'], 'linux').shell).toBe(false)
    expect(toolSpawn('npm', ['install'], 'darwin').shell).toBe(false)
    expect(toolSpawn('bun', ['install'], 'win32').shell).toBe(false)
    expect(toolSpawn('bunx', ['--bun', 'shadcn@latest'], 'win32').shell).toBe(false)
    expect(toolSpawn('git', ['init', '--quiet'], 'win32').shell).toBe(false)
  })

  test('an argument the shell would read as more than itself is refused, not passed', () => {
    for (const arg of ['a & calc', 'x|y', '"quoted"', '%PATH%', 'a b', '^x', '$(x)']) {
      expect(() => toolSpawn('npm', ['install', arg], 'win32')).toThrow('is not an argument it passes on as written')
    }
  })
})
