/**
 * A dev server and a build in the same project, at the same time.
 *
 * An agent builds or tests while the dev server is up, and someone starts the
 * dev server while a build runs. The generated entries differ between the two,
 * so neither may be reading the other's: a build that did failed over
 * answerTools() in an app that never uses it, because development offers tools
 * without being asked.
 */

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rscKit } from '../../src/vite'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rsc-beside-'))
  mkdirSync(join(root, 'src/app'), { recursive: true })
  writeFileSync(join(root, 'package.json'), '{ "name": "beside" }')
  writeFileSync(
    join(root, 'src/app/layout.tsx'),
    'export default function L({ children }: any) { return <html><body>{children}</body></html> }\n',
  )
  writeFileSync(join(root, 'src/app/page.tsx'), 'export default function P() { return <main>home</main> }\n')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

/** Starts one, and reads the entries it was told to use. */
async function start(command: 'serve' | 'build') {
  const plugins = rscKit({ projectRoot: root, sourceDir: join(root, 'src') }) as Array<{
    name?: string
    config?: (config: object, env: object) => Promise<any>
  }>
  const main = plugins.find((p) => p?.name === 'rsc-kit')!
  const mode = command === 'serve' ? 'development' : 'production'
  const { environments } = await main.config!({}, { command, mode })
  const files = ['rsc', 'ssr', 'client'].map((name) => environments[name].build.rollupOptions.input.index as string)

  return () => files.map((file) => readFileSync(file, 'utf-8'))
}

const offersTools = (entries: string[]) => entries.join('\n').includes('virtual:rsc-kit/tools')

test('a dev server started during a build leaves the build its own entries', async () => {
  const build = await start('build')
  const before = build()

  expect(offersTools(before)).toBe(false)
  expect(offersTools((await start('serve'))())).toBe(true)
  expect(build()).toEqual(before)
})

test('a build beside a running dev server leaves the dev server its own', async () => {
  const dev = await start('serve')
  const before = dev()

  await start('build')
  expect(dev()).toEqual(before)
})
