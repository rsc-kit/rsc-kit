import { passkey } from '@better-auth/passkey'
import { rscKitCookies } from '@rsc-kit/core/better-auth'
import { cache } from '@rsc-kit/core/cache'
import { headers } from '@rsc-kit/core/request'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
// Better Auth without Kysely, which only a database without an adapter needs.
import { betterAuth } from 'better-auth/minimal'
import { admin, lastLoginMethod, twoFactor } from 'better-auth/plugins'
import { ac, roles } from '../admin/roles'
import { env } from '../env'
import { type Database, db } from './database'
import * as schema from './database/schema'

// Opened when Better Auth first asks for it, not when this file loads: the
// build imports the app, and has no database.
const database = new Proxy({} as Database, {
  get: (_, key) => Reflect.get(db(), key),
})

export const auth = betterAuth({
  // What an authenticator app and a passkey prompt call this app.
  appName: '__NAME__',
  baseURL: env.BETTER_AUTH_URL,
  // Only a build made with SKIP_ENV_VALIDATION=1 is without one; it signs nothing.
  secret: env.BETTER_AUTH_SECRET || crypto.randomUUID(),
  database: drizzleAdapter(database, { provider: 'sqlite', schema, usePlural: true }),
  // Nobody registers: an admin adds them, in the panel's users.
  emailAndPassword: { enabled: true, disableSignUp: true },
  // The panel's login page counts attempts, so signing in goes through it alone.
  disabledPaths: [
    '/sign-in/email',
    '/two-factor/verify-totp',
    '/two-factor/verify-backup-code',
    '/passkey/generate-authenticate-options',
    '/passkey/verify-authentication',
  ],
  plugins: [
    // Roles, and adding, suspending and removing people. Who may is src/admin/roles.ts.
    admin({ ac, roles, defaultRole: 'viewer' }),
    // A code from an authenticator app, and passkeys: each turns them on for themselves, at /admin/security.
    twoFactor(),
    passkey(),
    // The login page says how they signed in last time.
    lastLoginMethod(),
    // Last: it puts the cookies the plugins before it set on the response.
    rscKitCookies(),
  ],
})

/** The visitor's session and user, or null. Looked up once per request. */
export const currentSession = cache(async () => auth.api.getSession({ headers: await headers() }))

/** Who is signed in, or null. */
export const currentUser = async () => (await currentSession())?.user ?? null
