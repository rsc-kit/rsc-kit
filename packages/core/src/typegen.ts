#!/usr/bin/env node
// rsc-kit-typegen: write the route types without starting Vite.
//
// The types - every url the app has, for <Link href> and redirect() - are
// written when the dev server or a build starts, and again when a dev server
// sees a route added. A typecheck run with neither, by an agent or in CI,
// read the types from the last start: a route added since failed with
// '"/admin"' is not assignable to type Route until something started Vite.
//
// The app's own vite.config is loaded, through the app's own Vite, so the
// plugin's options - sourceDir, outDir - are the ones it
// builds with. Only the plugin's config step runs, which is what writes them.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative } from 'node:path'
import { cwd, exit, stderr, stdout } from 'node:process'
import { pathToFileURL } from 'node:url'

interface PluginLike {
  name?: string
  config?: (config: object, env: { command: string; mode: string; rscKitTypegen?: boolean }) => unknown
  api?: { generatedFiles?: () => string[]; info?: () => Record<string, unknown>; sourceDir?: () => string }
}

async function flatten(option: unknown): Promise<PluginLike[]> {
  const value = await option

  if (Array.isArray(value)) return (await Promise.all(value.map(flatten))).flat()

  return value && typeof value === 'object' ? [value as PluginLike] : []
}

/**
 * Write the types; or, with `check`, say which committed generated files are
 * not what the route tree produces now, and change nothing.
 *
 * For CI: `rsc-kit-typegen --check` fails when the types were committed and
 * the routes have moved on since. Only files that were already
 * there are compared - one that is not committed is written fresh by every
 * build and cannot be stale - and every one is put back as it was.
 */
export async function typegen(root = cwd(), check = false): Promise<string[]> {
  const local = createRequire(join(root, 'package.json'))
  let vitePath: string

  try {
    vitePath = local.resolve('vite')
  } catch {
    throw new Error('No vite installed in ' + root + ". Run this from the app's directory.")
  }

  const vite = (await import(pathToFileURL(vitePath).href)) as {
    loadConfigFromFile: (
      env: { command: string; mode: string },
      file?: string,
      root?: string,
    ) => Promise<{ config: { plugins?: unknown[] } } | null>
  }

  // As a build would, when the question is whether what is committed is current.
  const env = check ? { command: 'build', mode: 'production' } : { command: 'serve', mode: 'development' }
  const loaded = await vite.loadConfigFromFile(env, undefined, root)
  // Said, so the plugin does not take this for a second dev server and wait
  // for the first to stop - see devLock.ts.
  const hook = { ...env, rscKitTypegen: true }

  if (!loaded) throw new Error('No vite.config found in ' + root + '.')

  const plugin = (await flatten(loaded.config.plugins ?? [])).find((p) => p.name === 'rsc-kit')

  if (!plugin?.config) throw new Error('The vite.config in ' + root + ' does not use rscKit().')

  if (!check) {
    await plugin.config({}, hook)

    return []
  }

  const generated = plugin.api?.generatedFiles?.() ?? []
  // A declaration's map is put back with it, and never compared.
  const files = generated.flatMap((f) => (f.endsWith('.d.ts') ? [f, f + '.map'] : [f]))
  const before = new Map(files.filter((f) => existsSync(f)).map((f) => [f, readFileSync(f, 'utf-8')]))
  const same = (f: string, text: string) => readFileSync(f, 'utf-8') === text

  try {
    await plugin.config({}, hook)

    return [...before].filter(([f, text]) => !f.endsWith('.map') && (!existsSync(f) || !same(f, text))).map(([f]) => f)
  } finally {
    // Only what the run changed: writing all of them back bumped every
    // generated file, and a dev server beside this reloads on those.
    for (const [f, text] of before) if (!existsSync(f) || readFileSync(f, 'utf-8') !== text) writeFileSync(f, text)
  }
}

// Run as a command, not when imported.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href || process.argv[1]?.endsWith('rsc-kit-typegen')) {
  const check = process.argv.includes('--check')

  typegen(cwd(), check)
    .then((stale) => {
      if (!check) {
        stdout.write('rsc-kit: route types written\n')

        return
      }

      if (stale.length === 0) {
        stdout.write('rsc-kit: generated files are current\n')

        return
      }

      stderr.write(
        'rsc-kit-typegen --check: these are committed and no longer what the routes produce:\n' +
          stale.map((f) => '  ' + relative(cwd(), f)).join('\n') +
          '\nRun rsc-kit-typegen and commit the result.\n',
      )
      exit(1)
    })
    .catch((error: unknown) => {
      stderr.write('rsc-kit-typegen: ' + (error instanceof Error ? error.message : String(error)) + '\n')
      exit(1)
    })
}

/**
 * What a build of the app in `root` will produce - `{ output: "server", ... }`
 * or `{ output: "export", dir }` - read before building, from the app's own
 * Vite config, evaluated the way a build evaluates it. A value computed in
 * the config, or RSC_OUTPUT in the environment, resolves exactly as the build
 * resolves it, because it is the same code deciding.
 */
export async function appInfo(root = cwd()): Promise<Record<string, unknown>> {
  const local = createRequire(join(root, 'package.json'))
  let vitePath: string

  try {
    vitePath = local.resolve('vite')
  } catch {
    throw new Error('No vite installed in ' + root + ". Run this from the app's directory.")
  }

  const vite = (await import(pathToFileURL(vitePath).href)) as {
    loadConfigFromFile: (
      env: { command: string; mode: string },
      file?: string,
      root?: string,
    ) => Promise<{ config: { plugins?: unknown[] } } | null>
  }
  // From inside the app, as a build runs: rscKit() takes its project root
  // from the working directory when the config creates it.
  const from = cwd()

  process.chdir(root)

  try {
    const loaded = await vite.loadConfigFromFile({ command: 'build', mode: 'production' }, undefined, root)

    if (!loaded) throw new Error('No vite.config found in ' + root + '.')

    const plugin = (await flatten(loaded.config.plugins ?? [])).find((p) => p.name === 'rsc-kit')

    if (!plugin?.api?.info) throw new Error('The vite.config in ' + root + ' does not use rscKit().')

    return plugin.api.info()
  } finally {
    process.chdir(from)
  }
}
