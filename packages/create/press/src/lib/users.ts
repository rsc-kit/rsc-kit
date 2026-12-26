import { and, eq } from 'drizzle-orm'
import { hashPassword } from 'better-auth/crypto'
import { accounts, db, sessions, users } from './database'

/** The one with the least first: a form starts on it. */
export const ROLES = ['viewer', 'editor', 'admin'] as const

export type Role = (typeof ROLES)[number]

/** Someone who can sign in with an email and a password. Nobody can register: an admin adds them. */
export async function createUser({
  name,
  email,
  role,
  password,
}: {
  name: string
  email: string
  role: Role
  password: string
}) {
  const now = new Date()
  const stamps = { createdAt: now, updatedAt: now }
  const hash = await hashPassword(password)
  const id = crypto.randomUUID()

  return db().transaction((tx) => {
    const user = tx
      .insert(users)
      .values({ id, name, email, role, emailVerified: true, ...stamps })
      .returning()
      .get()

    // Better Auth's own row for a password: the account is the user's id.
    tx.insert(accounts)
      .values({
        id: crypto.randomUUID(),
        userId: id,
        accountId: id,
        providerId: 'credential',
        password: hash,
        ...stamps,
      })
      .run()

    return user
  })
}

/** A new password, which signs them out everywhere. */
export async function setPassword(userId: string, password: string) {
  const hash = await hashPassword(password)

  await db()
    .update(accounts)
    .set({ password: hash, updatedAt: new Date() })
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'credential')))
  await db().delete(sessions).where(eq(sessions.userId, userId))
}
