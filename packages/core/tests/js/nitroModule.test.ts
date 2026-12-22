/**
 * What the plugin tells Nitro about the server it assembles.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rscKit, staticPresetProblem } from '../../src/vite'

let root: string

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function setupWith(options: Record<string, unknown>) {
  root = mkdtempSync(join(tmpdir(), 'rsc-nitro-'))
  mkdirSync(join(root, 'src/app'), { recursive: true })
  writeFileSync(join(root, 'src/app/page.tsx'), 'export default function P() { return <main>hi</main> }\n')

  const plugins = rscKit({ projectRoot: root, sourceDir: join(root, 'src'), outDir: join(root, '.rsc-kit') }) as Array<{
    name?: string
    nitro?: { setup(nitro: unknown): void }
  }>
  const main = plugins.find((p) => p?.name === 'rsc-kit')!
  const nitro = {
    options: { dev: false, preset: 'bun', output: { serverDir: join(root, '.output/server') }, ...options },
    hooks: { hook() {} },
  }

  main.nitro!.setup(nitro)

  return nitro.options as Record<string, any>
}

describe('the names of functions survive the bundle', () => {
  test('keepNames is on, so a renamed component still says what it was', () => {
    // The pages were prerendered against Vite's server bundles, where a
    // dependency runs from node_modules under its own names; Nitro bundles
    // it into the server and renames on a collision, J to J2. React's
    // resume of a stored shell compares component names, and a renamed one
    // was "Expected the resume to render <J> ... instead it rendered <J2>"
    // on every request, the hole rendered in the browser instead.
    const options = setupWith({})

    expect(options.rollupConfig.output.keepNames).toBe(true)
  })

  test('and an app that set its own output options keeps them', () => {
    const options = setupWith({ rollupConfig: { output: { keepNames: false, banner: '// mine' }, treeshake: false } })

    expect(options.rollupConfig).toEqual({ output: { keepNames: false, banner: '// mine' }, treeshake: false })
  })
})

describe('the worker script', () => {
  test("is served with no-cache, so a browser never installs a previous deploy's list against a new server", () => {
    const options = setupWith({})

    // max-age=0, not no-cache: Cloudflare's browser cache TTL rewrote
    // no-cache to max-age=14400 and left a max-age of zero alone.
    expect(options.routeRules['/sw.js'].headers['cache-control']).toBe('public, max-age=0, must-revalidate')
  })

  test("and an app's own rule for it is kept", () => {
    const options = setupWith({
      routeRules: {
        '/sw.js': { headers: { 'cache-control': 'max-age=60', 'x-mine': '1' } },
        '/api/**': { cors: true },
      },
    })

    expect(options.routeRules['/sw.js'].headers).toEqual({ 'cache-control': 'max-age=60', 'x-mine': '1' })
    expect(options.routeRules['/api/**']).toEqual({ cors: true })
  })
})

describe('the other files the build writes under a fixed name', () => {
  // The worker's imported code, the manifest and the icons have no hash to
  // change, so a heuristic cache would keep the last deploy's.
  test.each(['/sw-app.js', '/manifest.webmanifest', '/_app/**'])('%s revalidates every time', (path) => {
    const options = setupWith({})

    expect(options.routeRules[path].headers['cache-control']).toBe('public, max-age=0, must-revalidate')
  })

  test("an app's own header for one is kept", () => {
    const options = setupWith({ routeRules: { '/_app/**': { headers: { 'cache-control': 'max-age=3600' } } } })

    expect(options.routeRules['/_app/**'].headers['cache-control']).toBe('max-age=3600')
  })

  test('and a public/ file is left to the app', () => {
    const options = setupWith({})

    expect(
      Object.keys(options.routeRules).filter(
        (p) => !p.startsWith('/_') && !p.startsWith('/sw') && p !== '/manifest.webmanifest' && p !== '/assets/**',
      ),
    ).toEqual([])
  })
})

describe('a preset that keeps only what was prerendered', () => {
  // Nitro's static preset threw the server away while the build wrote a
  // server marker and a compile entry for an index.mjs never built; the
  // deploy that followed the marker failed on the missing file.
  test('is refused, with the export and the server it could be instead', () => {
    expect(() => setupWith({ preset: 'static', static: true })).toThrow(/output: 'export'/)
    expect(() => setupWith({ preset: 'github-pages', static: true })).toThrow(/github-pages preset builds no server/)
    expect(staticPresetProblem({ preset: 'static', static: true })).toContain(
      "rscKit({ output: 'export' }), with nitro() for vite dev only",
    )
  })

  test('and a preset that builds a server is not', () => {
    expect(staticPresetProblem({ preset: 'bun' })).toBeNull()
    expect(staticPresetProblem({ preset: 'cloudflare_module', static: false })).toBeNull()
  })
})
