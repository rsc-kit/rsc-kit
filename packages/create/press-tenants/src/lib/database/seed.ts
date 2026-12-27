import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { auth } from '../auth'
import { closeDb, db, users } from './index'
import { addSample } from './sample'

// Two teams with sample data and their owner, for a new database:
//
//   __RUN__ db:seed
//
// To start over, delete the file DATABASE_FILE names and run it again. Set
// ADMIN_PASSWORD to choose the owner's password; without it, a new one is shown.

async function seed() {
  if ((await db().$count(users)) > 0) {
    console.log('The database already has users, so nothing was added.')

    return
  }

  const email = process.env.ADMIN_EMAIL || 'admin@example.com'
  const password = process.env.ADMIN_PASSWORD || randomBytes(9).toString('base64url')
  const { user } = await auth.api.signUpEmail({ body: { name: 'Admin', email, password } })

  await db().update(users).set({ emailVerified: true }).where(eq(users.id, user.id))

  for (const [name, which] of [
    ['Workshop', 'workshop'],
    ['Pantry', 'pantry'],
  ] as const) {
    // Asked with a userId and no request, it is the server that makes it; they are its owner.
    const team = await auth.api.createOrganization({ body: { name, slug: which, userId: user.id } })

    await addSample(team.id, which)
  }

  // The scaffolder made the password itself, and says it once it is done.
  if (process.env.ADMIN_PASSWORD) console.log(`Sample data added, and the owner of two teams: ${email}`)
  else console.log(`Sample data added. Sign in at /admin as ${email} with the password ${password}`)
}

try {
  await seed()
} finally {
  closeDb()
}
