// Shared setup for the Go-adapter tests.
//
// It exists to enforce one thing: a single built bundle, built once, for the
// whole suite. Client references live in a global registry keyed by id, so two
// @vitejs/plugin-rsc bundles alive in one process evict each other's
// components — and the failure surfaces in whichever file loads a bundle
// third, as "client reference not found" against a component it never
// mentions. Every Go test therefore shares this build and this path.

import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')

/**
 * The engine's Go host server: a fixture on the published module, so a
 * contract change is released in rsc-kit/go first and this follows.
 */
export const adapterDir = join(packageRoot, 'tests/fixtures/go-host')
export const appDir = join(packageRoot, 'tests/fixtures/rsc-app')
// prerender.test.ts's directory, deliberately, and the whole point of this
// module: ONE bundle per process. Two @vitejs/plugin-rsc builds alive at once
// means two React copies and two client-reference registries, and the symptom
// lands in whichever file loses the race — a Link resolved out of the other
// bundle, rendering with a null ReactSharedInternals.H.
//
// Same app, same output path, so whichever file gets there first builds it and
// the rest import the module already in memory.
export const outDir = join(packageRoot, '.tmp/vite-test')
export const bundlePath = join(outDir, 'dist/rsc/index.js')

// happy-dom, registered by the DOM tests, replaces fetch and AbortController
// process-wide: its fetch blocks a plain-http request from a page it considers
// https, and its abort signal is one the runtime's own fetch will not accept.
// These tests exercise the round trip to Go; the timeout path is covered in
// hostCalls.test.ts against a stub, where no global is in the way.
export const realFetch = ((url: unknown, init: Record<string, unknown> = {}) =>
  Bun.fetch(url as string, { ...init, signal: undefined })) as unknown as typeof fetch

/** True when the fixture or the engine's source is newer than the built bundle, or it is absent. */
function stale(): boolean {
  if (!existsSync(bundlePath)) return true

  const built = statSync(bundlePath).mtimeMs

  const newest = (dir: string): number => {
    let latest = 0

    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      // The declarations live in .rsc-kit now rather than in here, so this
      // skip is only for a source tree left over from before the move —
      // counting them compares a build against its own output and rebuilds
      // every time.
      if (entry.isFile() && entry.name.startsWith('rsc-') && entry.name.endsWith('.d.ts')) continue

      const full = join(dir, entry.name)
      latest = Math.max(latest, entry.isDirectory() ? newest(full) : statSync(full).mtimeMs)
    }

    return latest
  }

  // The engine's own source counts too: the bundle is built from it, and a
  // check that watched only the fixture ran every engine test against the
  // bundle from before the change - a fix looked verified when nothing had
  // been rebuilt, and a regression looked green for the same reason.
  return Math.max(newest(appDir), newest(join(packageRoot, 'src'))) > built
}

let building: Promise<void> | null = null

/**
 * Build the fixture app, once per process and only when it has changed.
 *
 * NOTHING MAY DELETE outDir. The memo means the second caller does no work and
 * does not look, so a file that wiped the directory in its own afterAll left
 * every later file awaiting an already-resolved promise and then reading a
 * bundle that was no longer there. It fails as ENOENT in whichever file
 * happens to run after the one that cleaned up — engine.test.ts owned that
 * cleanup, and locally it ran last, so the suite passed here and failed on CI
 * for months of file-order luck. Leaving the directory in place is also what
 * makes stale() worth having: an unchanged fixture is built once and reused
 * across runs.
 */
export function buildFixtureOnce(): Promise<void> {
  building ??= (async () => {
    if (!stale()) return

    // The build runs with projectRoot as its cwd, so it has to exist first.
    mkdirSync(outDir, { recursive: true })

    const build = Bun.spawn(['bun', join(packageRoot, 'src/build-rsc-vite.ts')], {
      cwd: packageRoot,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        RSC_PROJECT_ROOT: outDir,
        FIXTURE_SOURCE_DIR: appDir,
        RSC_OUT_DIR: outDir,
        RSC_VITE_CONFIG: join(packageRoot, 'tests/fixtures/vite.rsc.config.mjs'),
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })

    // Both pipes drained while the build runs. Awaited only on exit, a build
    // that printed more than the pipe holds - a route table, a bundling
    // notice per dependency - blocked on its own stdout and never exited,
    // and every test file waited on it forever.
    const [, stderr, code] = await Promise.all([
      new Response(build.stdout).text(),
      new Response(build.stderr).text(),
      build.exited,
    ])

    if (code !== 0) {
      throw new Error(`fixture build failed:\n${stderr}`)
    }
  })()

  return building
}

/**
 * Start the example Go host on an ephemeral port.
 *
 * It prints its address before it serves, so this is a handshake rather than a
 * sleep — no race, and no fixed delay to tune.
 */
export async function startGoHost(secret: string): Promise<{ address: string; kill: () => void }> {
  const workDir = mkdtempSync(join(tmpdir(), 'rsckit-go-'))
  const binary = join(workDir, 'hostserver')

  const built = Bun.spawnSync(['go', 'build', '-o', binary, '.'], {
    cwd: adapterDir,
    stderr: 'pipe',
  })

  if (built.exitCode !== 0) throw new Error(`go build failed: ${built.stderr.toString()}`)

  const server = Bun.spawn([binary, '-secret', secret, '-addr', '127.0.0.1:0'], {
    stdout: 'pipe',
    env: { ...process.env },
  })
  const reader = (server.stdout as ReadableStream<Uint8Array>).getReader()
  const decoder = new TextDecoder()
  let banner = ''

  while (!banner.includes('\n')) {
    const { value, done } = await reader.read()
    if (done) break
    banner += decoder.decode(value, { stream: true })
  }

  reader.releaseLock()

  const address = banner.match(/listening on (\S+)/)?.[1]
  if (!address) throw new Error(`host server did not report an address: ${banner}`)

  return {
    address,
    kill: () => {
      server.kill()
      rmSync(workDir, { recursive: true, force: true })
    },
  }
}
