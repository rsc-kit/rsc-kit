import { describe, expect, test } from 'bun:test'
import * as d from '../src/database'
import { type DatabaseChoice, type Host, type Options, assertDataOptions, parseArgs } from '../src/options'
import * as t from '../src/templates'

const app = (over: Partial<Options> = {}): Options => ({
  lint: false,
  sourceDir: 'src',
  dir: '/tmp/my-app',
  name: 'my-app',
  host: 'bun',
  compiler: 'none',
  tailwind: false,
  validation: 'zod',
  env: true,
  install: false,
  git: false,
  core: '^0.1.0',
  db: 'sqlite',
  auth: true,
  ...over,
})

const EACH: [Host, DatabaseChoice][] = [
  ['bun', 'sqlite'],
  ['node', 'sqlite'],
  ['bun', 'postgres'],
  ['node', 'postgres'],
]

describe('the flags', () => {
  test('are read, with = or a space', () => {
    expect(parseArgs(['app', '--db=postgres', '--auth'])).toEqual({ dir: 'app', db: 'postgres', auth: true })
    expect(parseArgs(['app', '--db', 'sqlite', '--no-auth'])).toEqual({ dir: 'app', db: 'sqlite', auth: false })
  })

  test('a database that is not offered is refused by name', () => {
    expect(() => parseArgs(['app', '--db=mysql'])).toThrow(/--db must be sqlite, postgres or none; got "mysql"/)
  })

  test('sign-in without a database, and either on Workers, is refused', () => {
    expect(() => assertDataOptions(app({ db: 'none' }))).toThrow(/--auth keeps its users in a database/)
    expect(() => assertDataOptions(app({ host: 'worker' }))).toThrow(/--db is for Bun and Node/)
    expect(() => assertDataOptions(app())).not.toThrow()
    expect(() => assertDataOptions(app({ db: 'none', auth: false, host: 'worker' }))).not.toThrow()
  })
})

describe('the database', () => {
  test.each(EACH)('%s with %s gets one driver, and its own', (host, db) => {
    const source = d.database(app({ host, db }))
    const { deps } = d.databaseDependencies(app({ host, db }))
    const driver = db === 'postgres' ? "from 'pg'" : host === 'bun' ? "from 'bun:sqlite'" : "from 'node:sqlite'"
    const others = ["from 'pg'", "from 'bun:sqlite'", "from 'node:sqlite'"].filter((one) => one !== driver)

    expect(source).toContain(driver)
    for (const other of others) expect(source).not.toContain(other)
    expect('pg' in deps).toBe(db === 'postgres')
  })

  // npm has commit builds, 1.0.0-rc.5-ab785fc, that sort above rc.6: a range installs one.
  test('drizzle is pinned to one version, not a range', () => {
    const { deps, dev } = d.databaseDependencies(app())

    expect(deps['drizzle-orm']).toMatch(/^\d/)
    expect(dev['drizzle-kit']).toBe(deps['drizzle-orm']!)
  })

  test('only Postgres has a migrate script: SQLite migrates as it opens', () => {
    expect(t.scripts(app({ db: 'postgres' }))['db:migrate']).toContain('drizzle-kit migrate')
    expect(t.scripts(app())['db:migrate']).toBeUndefined()
    expect(t.scripts(app({ db: 'none', auth: false }))['db:generate']).toBeUndefined()
  })

  // A lone compiled binary has no folder beside it.
  test('the Postgres migrate command carries the migrations, rather than reading them where it runs', () => {
    const source = d.migrateCommand(app({ db: 'postgres' }))

    // From the file: the build's root is not the project's.
    expect(source).toContain("import.meta.glob<string>('../../database/migrations/*/migration.sql'")
    expect(source).not.toContain('resolve(')
    // None found is not an up to date database.
    expect(source).toContain('No migrations were built in')
  })

  test("Better Auth's tables are there with sign-in, and an example without", () => {
    expect(d.databaseSchema(app())).toContain('export const sessions')
    expect(d.databaseSchema(app({ auth: false }))).toContain('export const posts')
    expect(d.databaseSchema(app({ auth: false }))).not.toContain('export const sessions')
  })
})

describe('sign-in', () => {
  test('uses the build of Better Auth without Kysely, and lists the cookie plugin', () => {
    const source = d.auth(app())

    expect(source).toContain("from 'better-auth/minimal'")
    expect(source).toContain('plugins: [rscKitCookies()]')
  })

  // The build runs the app, in production mode, where Better Auth throws without one.
  test('a build without a secret can load it, and a server cannot without being told to', () => {
    expect(d.auth(app())).toContain('env.BETTER_AUTH_SECRET || crypto.randomUUID()')
    expect(d.auth(app({ env: false }))).toContain('process.env.SKIP_ENV_VALIDATION ? crypto.randomUUID() : undefined')
  })

  test('the action client knows who is signed in', () => {
    expect(t.actionClient(app())).toContain("from './auth'")
    expect(t.actionClient(app({ db: 'none', auth: false }))).not.toContain("from './auth'")
  })
})

describe('the variables', () => {
  test('the secret is in .env and never in .env.example', () => {
    const secret = () => 'made-for-this-test'

    expect(d.dotEnv(app(), secret)).toContain('BETTER_AUTH_SECRET=made-for-this-test')
    expect(t.envExample(app())).toMatch(/^BETTER_AUTH_SECRET=$/m)
  })

  test('a Postgres name has no hyphen, which it would need quoting for', () => {
    expect(d.dotEnv(app({ db: 'postgres' }), () => 's')).toContain('postgres://localhost:5432/my_app\n')
  })

  test('env.ts checks what the app reads', () => {
    const source = t.env(app({ db: 'postgres' }))

    for (const name of ['DATABASE_URL', 'BETTER_AUTH_URL', 'BETTER_AUTH_SECRET']) expect(source).toContain(`${name}:`)
  })

  test('git ignores the SQLite file and keeps the migrations', () => {
    expect(t.gitignore(app())).toContain('database/*.sqlite*')
    expect(t.gitignore(app())).not.toContain('database/migrations')
  })
})

describe('starting and stopping', () => {
  // A build runs register() too, and has no database to reach.
  test('Postgres is reached for at startup, unless the build said it has none', () => {
    const source = t.instrumentation(app({ db: 'postgres' }))

    expect(source).toContain('if (!process.env.SKIP_ENV_VALIDATION) await ping()')
    expect(source).toContain('await closeDb()')
  })

  // Opening the file migrates it, and a build must not migrate the live one.
  test('SQLite is closed as the server stops, and not opened as it starts', () => {
    const source = t.instrumentation(app())

    expect(source).toContain('export async function register() {}')
    expect(source).toContain('closeDb()')
    expect(source).not.toContain('ping')
  })

  test('without env.ts it does not import one', () => {
    expect(t.instrumentation(app({ env: false }))).not.toContain("import './env'")
    expect(t.instrumentation(app({ db: 'none', auth: false }))).not.toContain('./lib/database')
  })
})
