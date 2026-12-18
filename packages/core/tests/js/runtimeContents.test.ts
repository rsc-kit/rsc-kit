/**
 * What the client runtime carries, by the app it is built for.
 *
 * Every page with an interactive component loads the runtime, so a feature
 * most apps do not use is not in it: the build says which features an app has
 * (the defines in vite.ts) and the bundler drops the rest, or the feature is a
 * module only its own entry imports, or a file fetched when it is first
 * needed. Each of those is undone by an innocent edit - an import added to
 * navigate.ts, a define read through a constant - and nothing fails: the code
 * simply ships again. scripts/runtime-size.mjs would notice the bytes, not
 * say which; this says which.
 *
 * Bundled as the gate bundles it, from source: nothing here is run.
 */

import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

const entry = join(import.meta.dir, '../../src/js/createViteRscApp.ts')

/** What vite.ts defines for an app with no `offline` and no `subdomains`. */
const DEFAULT_APP = { __RSC_OFFLINE__: 'false', __RSC_SUBDOMAINS__: 'null' }

async function runtime(define: Record<string, string> = DEFAULT_APP, from = entry): Promise<string> {
  const result = await Bun.build({
    entrypoints: [from],
    target: 'browser',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"', ...define },
    plugins: [
      {
        // An import() is another file, as it is in an app's build.
        name: 'lazy',
        setup(build) {
          build.onResolve({ filter: /.*/ }, ({ kind, path }) =>
            kind === 'dynamic-import' ? { path, external: true } : undefined,
          )
        },
      },
    ],
    external: [
      'react',
      'react/*',
      'react-dom',
      'react-dom/*',
      'react-server-dom-webpack*',
      '@vitejs/plugin-rsc*',
      'virtual:*',
    ],
  })

  expect(result.success).toBe(true)
  expect(result.outputs).toHaveLength(1)

  return await result.outputs[0]!.text()
}

describe('the runtime of an app with none of them', () => {
  test('has nothing to say to a service worker', async () => {
    const code = await runtime()

    // updateStore.ts: the worker's news, and the request that confirms it.
    expect(code).not.toContain('rsc-kit:updated')
    expect(code).not.toContain('controllerchange')
    // tellWorkerServerBuild in navigate.ts.
    expect(code).not.toContain('rsc-kit:server-build')
    expect(code).not.toContain('serviceWorker')
  })

  test('places no url on a subdomain', async () => {
    // placed() in navigate.ts, down to `return url`.
    expect(await runtime()).not.toContain('www')
  })

  test('matches no url against a route table', async () => {
    const code = await runtime()

    // layoutChain's separator and bindSegments' kinds, from routing.ts: what
    // an export's client does in place of a server, in staticRoutes.ts.
    expect(code).not.toContain('catchAll')
    expect(code).not.toContain('encodeURIComponent(JSON.stringify(')
  })

  test('fetches the root Activity router and the image preloader when they are needed', async () => {
    const code = await runtime()

    expect(code).toMatch(/import\("\.\/ActivityRouter\.js"\)/)
    expect(code).toMatch(/import\("\.\/imagePreload\.js"\)/)
    // imagePreload.ts's row, and ActivityRouter's modes.
    expect(code).not.toContain('["$","img",')
    expect(code).not.toContain('"hidden"')
  })
})

describe('the runtime of an app with one', () => {
  test("offline: hears the worker, and tells it the server's build", async () => {
    const code = await runtime({ ...DEFAULT_APP, __RSC_OFFLINE__: 'true' })

    expect(code).toContain('rsc-kit:updated')
    expect(code).toContain('controllerchange')
    expect(code).toContain('rsc-kit:server-build')
  })

  test('subdomains: places a url', async () => {
    const code = await runtime({ ...DEFAULT_APP, __RSC_SUBDOMAINS__: '["merchant"]' })

    expect(code).toContain('www')
    expect(code).toContain('merchant')
  })

  test("output: 'export': its entry brings the matching with it", async () => {
    // The module the export's entry imports beside createViteRscApp.
    const code = await runtime(DEFAULT_APP, join(import.meta.dir, '../../src/js/staticRoutes.ts'))

    expect(code).toContain('catchAll')
    expect(code).toContain('encodeURIComponent(JSON.stringify(')
  })

  test('a bundler that defines neither keeps both, as before there was a define', async () => {
    const code = await runtime({})

    expect(code).toContain('rsc-kit:updated')
    expect(code).toContain('rsc-kit:server-build')
    expect(code).toContain('www')
  })
})
