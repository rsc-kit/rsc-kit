/**
 * An edited .env reaches the dev server.
 *
 * It used to need the server stopped and started: Vite looked for .env under
 * .rsc-kit/, so it neither read nor watched the app's, and what Bun and Nitro
 * had copied into process.env at startup won over the file after that.
 */

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { devEnvPlugin } from '../../src/devEnv'
import { rscKit } from '../../src/vite'

const NAMES = ['VITE_DEVENV_A', 'DEVENV_SECRET', 'DEVENV_SHELL', 'DEVENV_ADDED', 'DEVENV_URL']

let root: string
let watcher: EventEmitter

const env = (text: string, name = '.env') => writeFileSync(join(root, name), text)

function start(): void {
  watcher = new EventEmitter()
  ;(devEnvPlugin().configureServer as unknown as (server: object) => void)({
    config: { envDir: root, mode: 'development' },
    watcher,
  })
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rsc-dev-env-'))
  env('VITE_DEVENV_A=one\nDEVENV_SECRET=one\nDEVENV_SHELL=file\n')
  // What Bun or Nitro did on the way up, and one the shell set.
  process.env.VITE_DEVENV_A = 'one'
  process.env.DEVENV_SECRET = 'one'
  process.env.DEVENV_SHELL = 'shell'
  start()
})

afterEach(() => {
  for (const name of NAMES) delete process.env[name]
  rmSync(root, { recursive: true, force: true })
})

test('a changed, an added and a removed variable, before Vite restarts', () => {
  let seen: unknown

  // Vite's listener was there first, and is the one that restarts.
  watcher.removeAllListeners()
  watcher.on('change', () => (seen = [process.env.VITE_DEVENV_A, process.env.DEVENV_ADDED, process.env.DEVENV_URL]))
  ;(devEnvPlugin().configureServer as unknown as (server: object) => void)({
    config: { envDir: root, mode: 'development' },
    watcher,
  })

  env('VITE_DEVENV_A=two\nDEVENV_ADDED="a b"\nDEVENV_URL=http://$VITE_DEVENV_A\n')
  watcher.emit('change', join(root, '.env'))

  expect(seen).toEqual(['two', 'a b', 'http://two'])
  expect('DEVENV_SECRET' in process.env).toBe(false)
})

test("a variable the shell set keeps the shell's value", () => {
  env('DEVENV_SHELL=edited\n')
  watcher.emit('change', join(root, '.env'))
  expect(process.env.DEVENV_SHELL).toBe('shell')

  env('')
  watcher.emit('change', join(root, '.env'))
  expect(process.env.DEVENV_SHELL).toBe('shell')
})

test('.env.local appearing and going away', () => {
  env('DEVENV_SECRET=local\n', '.env.local')
  watcher.emit('add', join(root, '.env.local'))
  expect(process.env.DEVENV_SECRET).toBe('local')

  unlinkSync(join(root, '.env.local'))
  watcher.emit('unlink', join(root, '.env.local'))
  expect(process.env.DEVENV_SECRET).toBe('one')
})

test('any other file changes nothing', () => {
  env('DEVENV_SECRET=two\n')
  watcher.emit('change', join(root, 'package.json'))
  expect(process.env.DEVENV_SECRET).toBe('one')
})

test("Vite is pointed at the project's own .env, unless the app says where", async () => {
  mkdirSync(join(root, 'src/app'), { recursive: true })
  writeFileSync(join(root, 'src/app/page.tsx'), 'export default function P() { return <main>hi</main> }\n')
  writeFileSync(
    join(root, 'src/app/layout.tsx'),
    'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
  )

  const main = (
    rscKit({ projectRoot: root, sourceDir: join(root, 'src'), outDir: join(root, '.rsc-kit') }) as Array<{
      name?: string
      config?: (config: object, env: object) => Promise<{ envDir?: string }>
    }>
  ).find((p) => p?.name === 'rsc-kit')!
  const asked = { command: 'serve', mode: 'development' }

  expect((await main.config!({}, asked)).envDir).toBe(root)
  expect('envDir' in (await main.config!({ envDir: '/elsewhere' }, asked))).toBe(false)
})
