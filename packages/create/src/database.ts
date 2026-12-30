// The files a new app gets for a database, and for signing in on top of it.
//
// Drizzle for both databases, so what the app writes is the same whichever it
// picked. The driver is not asked: it follows from the runtime and the
// database, and asking is asking for a decision nobody has a reason to make.

import type { Options } from './options.js'

/** Where drizzle-kit writes the SQL, and the app reads it. */
const MIGRATIONS = 'database/migrations'

/** The SQLite file a new app starts with. */
const SQLITE_FILE = 'database/app.sqlite'

export const hasDatabase = (o: Pick<Options, 'db'>): boolean => o.db === 'sqlite' || o.db === 'postgres'

/** What the app installs for them. */
export function databaseDependencies(o: Options): { deps: Record<string, string>; dev: Record<string, string> } {
  if (!hasDatabase(o)) return { deps: {}, dev: {} }

  return {
    deps: {
      // Pinned: npm also carries builds of single commits, `1.0.0-rc.5-ab785fc`,
      // which sort above `1.0.0-rc.6`, so a range installs one of those.
      'drizzle-orm': '1.0.0-rc.6',
      ...(o.db === 'postgres' ? { pg: '^8.23.0' } : {}),
      ...(o.auth ? { 'better-auth': '^1.7.31' } : {}),
    },
    dev: {
      'drizzle-kit': '1.0.0-rc.6',
      ...(o.db === 'postgres' ? { '@types/pg': '^8.23.0' } : {}),
    },
  }
}

/**
 * `db:generate` writes the SQL for a change to the schema. SQLite applies it
 * when the app next opens the file; Postgres is shared by every copy of the
 * app that is running, so there it is a step of its own.
 */
export function databaseScripts(o: Options): Record<string, string> {
  if (!hasDatabase(o)) return {}

  // On Bun's own runtime, as Vite is: the bin has a node shebang, and a
  // machine with only Bun has no node.
  const kit = o.host === 'bun' ? 'bun --bun drizzle-kit' : 'drizzle-kit'

  return {
    'db:generate': `${kit} generate`,
    ...(o.db === 'postgres' ? { 'db:migrate': `${kit} migrate` } : {}),
  }
}

export function drizzleConfig(o: Options): string {
  const run = o.host === 'node' ? 'npm run' : 'bun run'
  const url = o.db === 'sqlite' ? `process.env.DATABASE_FILE || '${SQLITE_FILE}'` : `process.env.DATABASE_URL || ''`

  return `import { defineConfig } from 'drizzle-kit'

// \`${run} db:generate\` after a change to the schema writes the SQL for it.
${
  o.db === 'sqlite'
    ? '// The app applies what is new when it next opens the database.'
    : `// \`${run} db:migrate\` applies it.`
}
export default defineConfig({
  dialect: '${o.db === 'sqlite' ? 'sqlite' : 'postgresql'}',
  schema: './${o.sourceDir}/lib/database/schema.ts',
  out: './${MIGRATIONS}',
  dbCredentials: { url: ${url} },
})
`
}

export function database(o: Options): string {
  return o.db === 'sqlite' ? sqliteDatabase(o) : postgresDatabase(o)
}

function sqliteDatabase(o: Options): string {
  const onNode = o.host === 'node'
  const client = onNode ? 'DatabaseSync' : 'Sqlite'
  const run = onNode ? 'exec' : 'run'
  const file = o.env ? 'env.DATABASE_FILE' : `process.env.DATABASE_FILE || '${SQLITE_FILE}'`

  return `import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
${onNode ? "import { DatabaseSync } from 'node:sqlite'" : "import { Database as Sqlite } from 'bun:sqlite'"}
import { defineRelations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/${onNode ? 'node' : 'bun'}-sqlite'
import { migrate } from 'drizzle-orm/${onNode ? 'node' : 'bun'}-sqlite/migrator'
${o.env ? "import { env } from '../../env'\n" : ''}import * as schema from './schema'

export * from './schema'

function open() {
  const file = resolve(${file})

  mkdirSync(dirname(file), { recursive: true })

  const client = new ${client}(file)

  client.${run}('PRAGMA journal_mode = WAL')
  client.${run}('PRAGMA foreign_keys = ON')
  // A write that finds another in progress waits, rather than failing at once.
  client.${run}('PRAGMA busy_timeout = 5000')

  const database = drizzle({ client, relations: defineRelations(schema) })

  // Read from disk where the app runs, so ${MIGRATIONS} is deployed with it.
  migrate(database, { migrationsFolder: resolve('${MIGRATIONS}') })

  return database
}

export type Database = ReturnType<typeof open>

let opened: Database | undefined

/**
 * The database, opened and migrated on first use rather than when this file
 * loads: the build imports the app, and has no database to open.
 *
 *   const rows = await db().query.${o.auth ? 'users' : 'posts'}.findMany()
 */
export function db(): Database {
  return (opened ??= open())
}

/** Closes it, if it was opened. instrumentation.ts calls this as the server stops. */
export function closeDb(): void {
  opened?.$client.close()
  opened = undefined
}
`
}

function postgresDatabase(o: Options): string {
  return `import { defineRelations, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
${o.env ? "import { env } from '../../env'\n" : ''}import * as schema from './schema'

export * from './schema'

const options = {
  // An address that never answers is an error, not a wait without end.
  connectionTimeoutMillis: 10_000,
  // A build or a test that is done exits, rather than wait for idle connections.
  allowExitOnIdle: true,
}

function open() {
${
  o.env
    ? '  const client = new Pool({ connectionString: env.DATABASE_URL, ...options })\n'
    : `  const connectionString = process.env.DATABASE_URL

  // Without one, pg connects to whatever is on localhost.
  if (!connectionString) throw new Error('DATABASE_URL is missing')

  const client = new Pool({ connectionString, ...options })
`
}
  // A connection dropped while idle is replaced by the next query. Unhandled,
  // its error would stop the server.
  client.on('error', (error) => console.error('Postgres:', error.message))

  return drizzle({ client, relations: defineRelations(schema) })
}

export type Database = ReturnType<typeof open>

let opened: Database | undefined

/**
 * The database, opened on first use rather than when this file loads: the
 * build imports the app, and has no database to connect to.
 *
 *   const rows = await db().query.${o.auth ? 'users' : 'posts'}.findMany()
 */
export function db(): Database {
  return (opened ??= open())
}

/** Throws when Postgres cannot be reached. instrumentation.ts calls this as the server starts. */
export async function ping(): Promise<void> {
  await db().execute(sql\`select 1\`)
}

/** Closes the connections, if any were opened. instrumentation.ts calls this as the server stops. */
export async function closeDb(): Promise<void> {
  const open = opened

  opened = undefined
  await open?.$client.end()
}
`
}

export function databaseSchema(o: Options): string {
  const run = o.host === 'node' ? 'npm run' : 'bun run'
  const after =
    o.db === 'sqlite'
      ? `// After a change here, \`${run} db:generate\` writes the migration, and the app
// applies it when it next opens the database.`
      : `// After a change here, \`${run} db:generate\` writes the migration and
// \`${run} db:migrate\` applies it.`

  return o.auth ? authSchema(o, after) : starterSchema(o, after)
}

/** How each dialect spells the columns the schemas use. */
const columns = (o: Options) =>
  o.db === 'sqlite'
    ? {
        table: 'sqliteTable',
        core: 'sqlite-core',
        names: ['integer', 'sqliteTable', 'text'],
        time: (name: string) => `integer('${name}', { mode: 'timestamp_ms' })`,
        flag: (name: string) => `integer('${name}', { mode: 'boolean' })`,
      }
    : {
        table: 'pgTable',
        core: 'pg-core',
        names: ['boolean', 'pgTable', 'text', 'timestamp'],
        time: (name: string) => `timestamp('${name}', { withTimezone: true })`,
        flag: (name: string) => `boolean('${name}')`,
      }

function starterSchema(o: Options, after: string): string {
  const c = columns(o)
  const names = c.names.filter((name) => name !== 'boolean')

  return `import { ${names.join(', ')} } from 'drizzle-orm/${c.core}'

${after}

// An example, to replace with your own.
export const posts = ${c.table}('posts', {
  id: text().primaryKey().$defaultFn(() => crypto.randomUUID()),
  title: text().notNull(),
  createdAt: ${c.time('created_at')}
    .notNull()
    .$defaultFn(() => new Date()),
})
`
}

function authSchema(o: Options, after: string): string {
  const c = columns(o)
  const names = ['index', ...c.names].sort()

  return `import { ${names.join(', ')} } from 'drizzle-orm/${c.core}'

${after}

const timestamps = {
  createdAt: ${c.time('created_at')}.notNull(),
  updatedAt: ${c.time('updated_at')}.notNull(),
}

// Better Auth's four tables. The property names are the ones it asks for. Add
// columns and tables of your own beside them; a Better Auth plugin that needs
// more says which in its documentation.
export const users = ${c.table}('users', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: ${c.flag('email_verified')}.notNull().default(false),
  image: text(),
  ...timestamps,
})

export const sessions = ${c.table}(
  'sessions',
  {
    id: text().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text().notNull().unique(),
    expiresAt: ${c.time('expires_at')}.notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    ...timestamps,
  },
  (table) => [index('sessions_user_id').on(table.userId)],
)

// A way of signing in: a password's hash, or a provider's tokens.
export const accounts = ${c.table}(
  'accounts',
  {
    id: text().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: ${c.time('access_token_expires_at')},
    refreshTokenExpiresAt: ${c.time('refresh_token_expires_at')},
    scope: text(),
    password: text(),
    ...timestamps,
  },
  (table) => [index('accounts_user_id').on(table.userId)],
)

// Values that are good for a while, such as a password reset's token.
export const verifications = ${c.table}(
  'verifications',
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: ${c.time('expires_at')}.notNull(),
    ...timestamps,
  },
  (table) => [index('verifications_identifier').on(table.identifier)],
)
`
}

/** The release step for Postgres: `./app migrate`, before the new version takes traffic. */
export const migrateCommand = (o: Options): string => `import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { defineCommand } from '@rsc-kit/core/commands'
import { db } from '../lib/database'

export const description = 'Apply the database migrations'

// Built into the app, so it can be deployed with no ${MIGRATIONS} beside it.
const migrations = import.meta.glob<string>('${'../'.repeat(o.sourceDir.split('/').length + 1)}${MIGRATIONS}/*/migration.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
})

export default defineCommand(async () => {
  if (!Object.keys(migrations).length) throw new Error('No migrations were built in: run db:generate, then build.')

  // Drizzle reads them from a folder, so they are given one while it runs.
  const migrationsFolder = await mkdtemp(join(tmpdir(), 'migrations-'))

  try {
    for (const [file, sql] of Object.entries(migrations)) {
      const folder = join(migrationsFolder, basename(dirname(file)))

      await mkdir(folder)
      await writeFile(join(folder, 'migration.sql'), sql)
    }

    await migrate(db(), { migrationsFolder })
  } finally {
    await rm(migrationsFolder, { recursive: true })
  }

  console.log('The database is up to date.')
})
`

export function auth(o: Options): string {
  const from = o.env ? 'env' : 'process.env'
  // Better Auth refuses to start in production without a secret, and a build
  // is one. env.ts has already refused a server that lacks it.
  const secret = o.env
    ? 'env.BETTER_AUTH_SECRET || crypto.randomUUID()'
    : 'process.env.BETTER_AUTH_SECRET || (process.env.SKIP_ENV_VALIDATION ? crypto.randomUUID() : undefined)'

  return `import { rscKitCookies } from '@rsc-kit/core/better-auth'
import { cache } from '@rsc-kit/core/cache'
import { headers } from '@rsc-kit/core/request'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
// Better Auth without Kysely, which only a database without an adapter needs.
import { betterAuth } from 'better-auth/minimal'
${o.env ? "import { env } from '../env'\n" : ''}import { type Database, db } from './database'
import * as schema from './database/schema'

// Opened when Better Auth first asks for it, not when this file loads: the
// build imports the app, and has no database.
const database = new Proxy({} as Database, {
  get: (_, key) => Reflect.get(db(), key),
})

export const auth = betterAuth({
  baseURL: ${from}.BETTER_AUTH_URL,
  // Only a build made with SKIP_ENV_VALIDATION=1 is without one; it signs nothing.
  secret: ${secret},
  database: drizzleAdapter(database, { provider: '${o.db === 'sqlite' ? 'sqlite' : 'pg'}', schema, usePlural: true }),
  // Anyone can register. \`disableSignUp: true\` in here stops that.
  emailAndPassword: { enabled: true },
  // Last: it puts the cookies the plugins before it set on the response.
  plugins: [rscKitCookies()],
})

/** The visitor's session and user, or null. Looked up once per request. */
export const currentSession = cache(async () => auth.api.getSession({ headers: await headers() }))

/** Who is signed in, or null. */
export const currentUser = async () => (await currentSession())?.user ?? null
`
}

/** Better Auth's own endpoints: OAuth callbacks, passkeys, its browser client. */
export const authRoute = `import { auth } from '../../../../lib/auth'

export const GET = (request: Request) => auth.handler(request)
export const POST = GET
`

/** The names the app reads, for env.ts, .env.example and .env. */
export interface Variable {
  name: string
  kind: 'url' | 'str'
  /** What a new app runs with on the machine it was made on. */
  value: string
  comment: string
  /** Left blank in .env.example, which is committed. */
  secret?: boolean
}

export function variables(o: Options, makeSecret: () => string = () => ''): Variable[] {
  if (!hasDatabase(o)) return []

  // Postgres has no hyphens in an unquoted name, so neither does the default.
  const name = o.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')

  return [
    o.db === 'sqlite'
      ? { name: 'DATABASE_FILE', kind: 'str', value: SQLITE_FILE, comment: 'The SQLite file, created on first use.' }
      : {
          name: 'DATABASE_URL',
          kind: 'url',
          value: `postgres://localhost:5432/${name}`,
          comment: 'Postgres. Create the database first.',
        },
    ...(o.auth
      ? ([
          {
            name: 'BETTER_AUTH_URL',
            kind: 'url',
            value: 'http://localhost:3000',
            comment:
              'Where the app is reached; signing in from any other address is refused.\n# The dev server and a build are both on 3000 here.',
          },
          {
            name: 'BETTER_AUTH_SECRET',
            kind: 'str',
            value: makeSecret(),
            comment: 'Signs the sessions. At least 32 characters: openssl rand -base64 32',
            secret: true,
          },
        ] as const)
      : []),
  ]
}

/** The lines of a .env: `example` leaves a secret blank. */
export const variableLines = (list: Variable[], example: boolean): string =>
  list.map((v) => `# ${v.comment}\n${v.name}=${example && v.secret ? '' : v.value}\n`).join('')

/** The app's own .env, so it runs before anything is edited. Ignored by git. */
export function dotEnv(o: Options, makeSecret: () => string): string {
  return variableLines(variables(o, makeSecret), false)
}
