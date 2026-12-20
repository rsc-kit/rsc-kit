// The fixture app, built once for every test that renders it.
//
// It exists to enforce one thing: a single built bundle, built once, for the
// whole suite. Client references live in a global registry keyed by id, so two
// @vitejs/plugin-rsc bundles alive in one process evict each other's
// components — and the failure surfaces in whichever file loads a bundle
// third, as "client reference not found" against a component it never
// mentions. Every test therefore shares this build and this path.

import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')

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

type Load = (name: string, ...args: unknown[]) => Promise<unknown>

/** Answer the fixture's load() with `data` until the returned function is called. */
export function installFixtureData(data: Load | null): () => void {
  const holder = globalThis as { __rscFixtureData?: Load | null }
  const before = holder.__rscFixtureData

  holder.__rscFixtureData = data

  return () => {
    holder.__rscFixtureData = before
  }
}
