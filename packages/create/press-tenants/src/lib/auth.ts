import { passkey } from '@better-auth/passkey'
import { rscKitCookies } from '@rsc-kit/core/better-auth'
import { cache } from '@rsc-kit/core/cache'
import { headers } from '@rsc-kit/core/request'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { isAPIError } from 'better-auth/api'
// Better Auth without Kysely, which only a database without an adapter needs.
import { betterAuth } from 'better-auth/minimal'
import { lastLoginMethod, organization, twoFactor } from 'better-auth/plugins'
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
  // Anyone may register, at /admin/register.
  emailAndPassword: { enabled: true },
  // The panel's own pages count attempts, so signing in and up go through them alone.
  disabledPaths: [
    '/sign-up/email',
    '/sign-in/email',
    '/two-factor/verify-totp',
    '/two-factor/verify-backup-code',
    '/passkey/generate-authenticate-options',
    '/passkey/verify-authentication',
  ],
  plugins: [
    // Teams, their members and invitations. What each role may do is src/admin/roles.ts.
    organization({
      ac,
      roles,
      // A team's records go with it, so it is not one press of a button.
      disableOrganizationDeletion: true,
      // Set this once the app sends mail and asks for emails to be confirmed: until
      // then, whoever has an invitation's link can register with the email it is for.
      // requireEmailVerificationOnInvitation: true,
      async sendInvitationEmail({ id, email, organization }) {
        // Send this with your mail provider. Until then the link is here, and
        // under Copy link on the Team page.
        console.log(`Invitation to ${organization.name} for ${email}: ${env.BETTER_AUTH_URL}/invite/${id}`)
      },
    }),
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

/** The visitor's role in a team, or null for one they are not in. Read once per request, so a change counts from the next. */
export const roleIn = cache(async (organizationId: string): Promise<string | null> => {
  try {
    return (await auth.api.getActiveMemberRole({ query: { organizationId }, headers: await headers() })).role
  } catch (error) {
    // Better Auth said no. A database that is down is not a no.
    if (isAPIError(error) && error.statusCode < 500) return null

    throw error
  }
})
