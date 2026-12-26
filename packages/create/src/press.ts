// The admin panel's app: `--press`.
//
// A directory of real files, unlike the rest of this package. Nothing in it
// depends on a choice - Tailwind, Zod, SQLite and Better Auth are all given -
// so there is one copy, and it is read, linted and formatted as the code it is.

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Flags, Options } from './options.js'

/** Who the first admin signs in as. */
export const ADMIN_EMAIL = 'admin@example.com'

/** Beside dist/ in the package, and beside src/ in a checkout. */
const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), '../press')

/**
 * What --press decides, and a flag that says otherwise refused by name rather
 * than ignored.
 */
export function pressFlags(flags: Flags): Flags {
  if (!flags.press) return flags

  const against: [boolean, string][] = [
    [flags.host === 'worker', '--host=worker'],
    [flags.tailwind === false, '--no-tailwind'],
    [flags.db !== undefined && flags.db !== 'sqlite', `--db=${flags.db}`],
    [flags.auth === false, '--no-auth'],
    [flags.env === false, '--no-env'],
    [flags.validation !== undefined && flags.validation !== 'zod', `--validation=${flags.validation}`],
    [flags.init === true, '--init'],
    [flags.kit !== undefined, '--kit'],
  ]
  const refused = against.find(([is]) => is)?.[1]

  if (refused) {
    throw new Error(
      `--press is a whole app, on SQLite, Better Auth, Tailwind and Zod, for Bun or Node: it cannot take ${refused}. ` +
        'To add a panel to an app of your own, see https://docs.rsc-kit.dev/guides/admin/',
    )
  }

  // Asked nothing: what would be asked is already answered.
  return { ...flags, yes: true, tailwind: true, validation: 'zod', env: true, db: 'sqlite', auth: true, shadcn: false }
}

/** Its files, with the app's name and commands in them. */
export function pressFiles(o: Options): [string, string][] {
  const run = o.host === 'node' ? 'npm run' : 'bun run'

  if (!existsSync(TEMPLATE)) throw new Error(`The --press files are missing from this package: ${TEMPLATE}`)

  return readdirSync(TEMPLATE, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const full = join(entry.parentPath, entry.name)
      const inside = full.slice(TEMPLATE.length + 1).replaceAll('\\', '/')
      const text = readFileSync(full, 'utf-8').replaceAll('__NAME__', o.name).replaceAll('__RUN__', run)
      const elsewhere = o.sourceDir !== 'src'

      return [
        elsewhere ? inside.replace(/^src\//, `${o.sourceDir}/`) : inside,
        // Only the files that name the directory: the rest import through @/.
        elsewhere && /^(README\.md|components\.json)/.test(inside)
          ? text.replace(/(^|[\s"'`/])src\//gm, `$1${o.sourceDir}/`)
          : text,
      ] as [string, string]
    })
    .sort(([a], [b]) => a.localeCompare(b))
}

/** What the panel and its look need on top of the database's and auth's. */
export function pressDependencies(
  o: Options,
  press: string,
): { deps: Record<string, string>; dev: Record<string, string> } {
  return {
    deps: {
      '@rsc-kit/press': press,
      '@fontsource-variable/geist': '^5.3.0',
      '@base-ui/react': '^1.10.0',
      'class-variance-authority': '^0.7.1',
      cn: '^0.5.1',
      'lucide-react': '^1.66.0',
      'tw-animate-css': '^1.4.0',
    },
    dev: {
      shadcn: '^4.23.0',
      // Node runs a TypeScript file, but not its extensionless imports.
      ...(o.host === 'node' ? { tsx: '^4.20.0' } : {}),
    },
  }
}

export function pressScripts(o: Options): Record<string, string> {
  const seed = `${o.sourceDir}/lib/database/seed.ts`

  return { 'db:seed': o.host === 'node' ? `tsx --env-file-if-exists=.env ${seed}` : `bun ${seed}` }
}

/** What the smoke test gains: the login in front of the panel, and the roles. */
export function pressTest(o: Options): { imports: string; setup: string; tests: string } {
  const equal = (actual: string, expected: string) =>
    o.host === 'node' ? `assert.equal(${actual}, ${expected})` : `expect(${actual}).toBe(${expected})`

  return {
    imports: `import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { may } from '../${o.sourceDir}/admin/roles'
`,
    setup: `
// A database of its own, not the one the dev server is using.
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), '${o.name}-')), 'test.sqlite')
`,
    tests: `
describe('the panel', () => {
  test('asks a visitor to sign in', async () => {
    const res = await app.fetch('/admin/products')

    ${equal("res.headers.get('location')?.split('?')[0]", "'/admin/login'")}
    ${equal("(await app.fetch('/admin/login')).status", '200')}
  })

  test('lets a viewer look, an editor change, and only an admin manage users', () => {
    ${equal("may('viewer', { resource: 'products', operation: 'view' })", 'true')}
    ${equal("may('viewer', { resource: 'products', operation: 'update' })", 'false')}
    ${equal("may('editor', { resource: 'products', operation: 'update' })", 'true')}
    ${equal("may('editor', { resource: 'users', operation: 'view' })", 'false')}
    ${equal("may('admin', { resource: 'users', operation: 'delete' })", 'true')}
  })
})
`,
  }
}
