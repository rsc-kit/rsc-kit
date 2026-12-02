// `create-rsc-kit my-app --kit js`: a starter kit, not a scaffold.
//
// A kit is a finished app in its own repository - auth, settings, the UI -
// so nothing here generates it. The kit's latest release is downloaded as it
// is - a release, not main, so two people creating an app a day apart get the
// same code, and its committed lockfile the same dependencies - renamed for the new app, and set up by the kit's own `setup`
// script, which is the same step its README gives anyone who clones it.

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { insideRepository } from './git.js'
import { runTool } from './tool.js'

export interface Kit {
  /** The GitHub repository the kit is downloaded from. */
  repository: string
  /** What runs the kit's scripts: its README's own commands. */
  packageManager: (invokedByBun: boolean) => 'bun' | 'npm'
  /** The command that starts it, for the closing message. */
  dev: (pm: 'bun' | 'npm') => string
  /** What else the machine needs, said before anything is downloaded. */
  needs?: string
}

export const KITS: Record<string, Kit> = {
  // Bun or Node, whichever ran create: its setup installs with that one.
  js: {
    repository: 'rsc-kit/js-starter-kit',
    packageManager: (bun) => (bun ? 'bun' : 'npm'),
    dev: (pm) => `${pm} run dev`,
  },
  go: {
    repository: 'rsc-kit/go-starter-kit',
    packageManager: () => 'npm',
    dev: () => 'npm run dev',
    needs: 'Go, to build and run the server behind the renderer',
  },
}

/**
 * The kit a --kit value names, or a refusal that says what to run instead.
 * Laravel's kit is a Laravel application, and `laravel new` is what installs
 * one: Composer, the app key, the migrations.
 */
export function resolveKit(name: string): Kit {
  // Its own keys only: --kit constructor is not a kit.
  if (Object.hasOwn(KITS, name)) return KITS[name]!

  if (name === 'laravel') {
    throw new Error(
      "The Laravel kit is installed by Laravel's installer:\n\n    laravel new my-app --using=rsc-kit/laravel-starter-kit",
    )
  }

  throw new Error(`--kit must be one of ${Object.keys(KITS).join(', ')} or laravel; got ${JSON.stringify(name)}`)
}

/** The package.json with the app's name in place of the kit's. */
export function renamed(packageJson: string, name: string): string {
  const pkg = JSON.parse(packageJson) as Record<string, unknown>
  const indent = /^\{\n( +|\t)"/.exec(packageJson)?.[1] ?? '    '

  return JSON.stringify({ ...pkg, name }, null, indent) + '\n'
}

export interface KitOptions {
  dir: string
  name: string
  kit: Kit
  install: boolean
  git: boolean
  invokedByBun: boolean
  log: (line: string) => void
  /** For tests: what answers the release lookup and the download. */
  fetch?: typeof fetch
}

/**
 * The tag of the kit's latest release. GitHub answers /releases/latest with a
 * redirect to /releases/tag/<tag>; read from the redirect rather than the API,
 * which allows an address sixty calls an hour. A kit with no release is
 * refused, not taken from main: what main holds that day is what the pin is
 * there to keep out.
 */
export async function latestRelease(repository: string, fetcher: typeof fetch = fetch): Promise<string> {
  const page = `https://github.com/${repository}/releases/latest`
  const response = await fetcher(page, { redirect: 'manual' })
  const tag = /\/releases\/tag\/([^/?#]+)$/.exec(response.headers.get('location') ?? '')?.[1]

  if (response.status < 300 || response.status >= 400 || !tag) {
    throw new Error(`Could not find a release of ${repository}: ${response.status} from ${page}`)
  }

  return decodeURIComponent(tag)
}

/**
 * Download, rename, set up. Returns the commands left for the person to run.
 * Refuses a directory that has anything in it: a kit is a whole app, and
 * unpacking one over files that are there would mix the two silently.
 */
export async function createFromKit(o: KitOptions): Promise<string[]> {
  if (existsSync(o.dir) && readdirSync(o.dir).length > 0) {
    throw new Error(`${o.dir} is not empty. A kit is a whole app; pick a new directory for it.`)
  }

  const tag = await latestRelease(o.kit.repository, o.fetch)
  const url = `https://codeload.github.com/${o.kit.repository}/tar.gz/refs/tags/${encodeURIComponent(tag)}`

  o.log(`Downloading ${o.kit.repository} ${tag}…`)

  const response = await (o.fetch ?? fetch)(url)

  if (!response.ok) throw new Error(`Could not download ${o.kit.repository}: ${response.status} from ${url}`)

  const archive = join(mkdtempSync(join(tmpdir(), 'rsc-kit-')), 'kit.tar.gz')

  writeFileSync(archive, new Uint8Array(await response.arrayBuffer()))
  mkdirSync(o.dir, { recursive: true })

  // GitHub's archive holds one top directory, <repo>-<version>; its contents are the app.
  const tar = spawnSync('tar', ['-xzf', archive, '--strip-components=1', '-C', o.dir], { stdio: 'inherit' })

  if (tar.status !== 0) throw new Error(`Could not unpack ${o.kit.repository}: tar exited with ${tar.status}`)

  const manifest = join(o.dir, 'package.json')

  // A file of the kit's own, not a link out of it: the rename below writes
  // wherever this path leads.
  if (!lstatSync(manifest).isFile()) throw new Error(`${o.kit.repository} has no package.json of its own.`)

  writeFileSync(manifest, renamed(readFileSync(manifest, 'utf8'), o.name))

  const pm = o.kit.packageManager(o.invokedByBun)
  const setup = [`${pm} install`, `${pm} run setup`]
  const run = (command: string) => {
    const [bin, ...args] = command.split(' ')

    return runTool(bin!, args, { cwd: o.dir, stdio: 'inherit' }).status === 0
  }

  // Not inside a repository that is already there: see index.ts.
  if (o.git && !insideRepository(o.dir)) run('git init --quiet')

  // The kit's setup writes .env with fresh secrets and installs; dev writes
  // the server-action stubs as it starts, so there is no build to wait for.
  if (o.install) {
    o.log('Setting up: dependencies and .env…')

    if (!setup.every(run)) {
      o.log('Setup did not finish; the files are there. Run it again yourself:')

      return [...setup, o.kit.dev(pm)]
    }

    return [o.kit.dev(pm)]
  }

  return [...setup, o.kit.dev(pm)]
}
