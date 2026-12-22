/**
 * An edited .env, picked up by the dev server.
 *
 * Vite restarts when an env file changes, and a restart alone changes
 * nothing: Bun and Nitro copied the file into process.env when the server
 * started, and both Vite and Nitro let a variable already in process.env win
 * over the file. So the names the files put there are brought up to date
 * before the restart reads them - vite.config.ts and an env.ts it imports
 * included.
 *
 * A variable the shell set is left alone: its value is not the file's.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { loadEnv } from 'vite'
import type { Plugin } from 'vite'

type Values = Map<string, string>

/** What the env files last held, by directory. On globalThis: a restart loads this module's plugin again. */
const APPLIED = Symbol.for('rsc-kit.dev-env')

export function envFiles(mode: string, dir: string): string[] {
  return ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`].map((name) => join(dir, name))
}

/**
 * The files' own values, expanded as Vite expands them.
 *
 * loadEnv answers with process.env's value where there is one, so the names
 * are taken out of it for the length of the call. NODE_ENV is Vite's to
 * decide and is never touched.
 */
function fileValues(mode: string, dir: string): Values {
  const names = new Set<string>()

  for (const file of envFiles(mode, dir)) {
    if (!existsSync(file)) continue

    for (const [, name] of readFileSync(file, 'utf-8').matchAll(/^\s*(?:export\s+)?([\w.-]+)\s*[=:]/gm)) {
      if (name !== 'NODE_ENV') names.add(name!)
    }
  }

  const held = new Map([...names].map((name) => [name, process.env[name]]))
  const values: Values = new Map()

  try {
    for (const name of names) delete process.env[name]

    const loaded = loadEnv(mode, dir, '')

    for (const name of names) if (loaded[name] !== undefined) values.set(name, loaded[name])
  } finally {
    for (const [name, value] of held) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }

  return values
}

/** Brings process.env in line with the files, and remembers what they held. */
export function refreshDevEnv(mode: string, dir: string): void {
  const holder = globalThis as { [APPLIED]?: Map<string, Values> }
  const applied = (holder[APPLIED] ??= new Map())
  const before = applied.get(dir)
  const after = fileValues(mode, dir)

  applied.set(dir, after)

  // The first look: process.env already holds what the files say.
  if (!before) return

  for (const name of new Set([...before.keys(), ...after.keys()])) {
    const value = after.get(name)

    if (value === before.get(name)) continue
    // Not what the file said, so not from the file: the shell's.
    if (process.env[name] !== undefined && process.env[name] !== before.get(name)) continue

    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

export function devEnvPlugin(): Plugin {
  return {
    name: 'rsc-kit:dev-env',
    apply: 'serve',

    configureServer(server) {
      const { envDir, mode } = server.config

      if (!envDir) return

      const files = new Set(envFiles(mode, envDir).map((file) => resolve(file)))
      const refresh = (file: string): void => {
        if (files.has(resolve(file))) refreshDevEnv(mode, envDir)
      }

      refreshDevEnv(mode, envDir)

      // Ahead of Vite's own listener, which is the one that restarts.
      for (const event of ['add', 'change', 'unlink'] as const) server.watcher.prependListener(event, refresh)
    },
  }
}
