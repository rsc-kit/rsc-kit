import { eq } from 'drizzle-orm'
import { Ban, ShieldOff, UserCheck, UserCog } from 'lucide-react'
import * as z from 'zod'
import { ActionValidationError, refuse } from '@rsc-kit/core/action'
import { headers } from '@rsc-kit/core/request'
import { defineResource } from '@rsc-kit/press'
import { auth, currentUser } from '@/lib/auth'
import { db, twoFactors, users as table } from '@/lib/database'
import { ROLES } from '../roles'
import { tableSource } from '../source'

type User = typeof table.$inferSelect & { password?: string }

const form = z.object({
  name: z.string().min(2, 'At least two characters'),
  email: z.email().toLowerCase(),
  role: z.enum(ROLES),
  password: z.string().min(8, 'At least eight characters').max(128),
})

type Values = z.infer<typeof form>

const source = tableSource<typeof table>(table)

/**
 * Who can sign in. Only an admin sees this - see roles.ts. Every change is
 * Better Auth's to make, asked as the admin who is signed in.
 */
export const users = defineResource<User>()({
  name: 'users',
  key: 'id',
  title: 'name',
  icon: UserCog,
  description: 'Who can sign in here, and what they may do.',
  source: {
    ...source,
    async find(id, context) {
      const user = await source.find(id, context)

      // Its hash is in Better Auth's accounts. The form is only told there is one.
      return user && { ...user, password: 'set' }
    },
    async create({ name, email, role, password }: Values, context) {
      await emailFree(email)

      const { user } = await auth.api.createUser({
        // Added by an admin, so there is no link to click.
        body: { name, email, role, password, data: { emailVerified: true } },
        headers: await headers(),
      })

      return (await source.find(user.id, context))!
    },
    async update(id, { password, ...data }: Partial<Values>, context) {
      if (data.email) await emailFree(data.email, id)
      if (data.role && data.role !== 'admin') await notYourself(id, 'You cannot take the admin role from yourself.')

      const asked = await headers()

      await auth.api.adminUpdateUser({ body: { userId: id, data }, headers: asked })

      if (password) {
        await auth.api.setUserPassword({ body: { userId: id, newPassword: password }, headers: asked })
        // Whoever knew the old one is signed out everywhere.
        await auth.api.revokeUserSessions({ body: { userId: id }, headers: asked })
      }

      return (await source.find(id, context))!
    },
    async delete(id) {
      await notYourself(id, 'You cannot delete yourself.')
      await auth.api.removeUser({ body: { userId: id }, headers: await headers() })
    },
  },
  table: (col) => [
    col.text('name').searchable().sortable(),
    col.text('email').searchable(),
    col.badge('role'),
    col.boolean('twoFactorEnabled').label('Two-factor'),
    col.boolean('banned').label('Suspended'),
    col.date('createdAt').label('Added').sortable(),
  ],
  filters: ['role'],
  form,
  fields: {
    role: { description: 'An editor changes records, a viewer looks, and an admin also manages users.' },
    // Drawn as a password and never sent back: left empty on an edit, it stays as it is.
    password: { type: 'secret' },
  },
  rowActions: [
    {
      name: 'suspend',
      label: 'Suspend',
      icon: Ban,
      done: 'suspended',
      destructive: true,
      confirm: 'They are signed out everywhere, and cannot sign in until you restore them.',
      when: (user: User) => !user.banned,
      async run(user: User) {
        await notYourself(user.id, 'You cannot suspend yourself.')
        await auth.api.banUser({ body: { userId: user.id }, headers: await headers() })
      },
    },
    {
      name: 'restore',
      label: 'Restore',
      icon: UserCheck,
      done: 'restored',
      when: (user: User) => user.banned,
      async run(user: User) {
        await auth.api.unbanUser({ body: { userId: user.id }, headers: await headers() })
      },
    },
    {
      name: 'two-factor-off',
      label: 'Turn off two-factor',
      icon: ShieldOff,
      destructive: true,
      confirm:
        'For someone who lost their phone and their backup codes. Their password alone signs them in after this.',
      when: (user: User) => user.twoFactorEnabled,
      // The one change Better Auth leaves to whoever it is, so it is made here.
      async run(user: User) {
        await db().delete(twoFactors).where(eq(twoFactors.userId, user.id))
        await db().update(table).set({ twoFactorEnabled: false }).where(eq(table.id, user.id))

        return `Two-factor is off for ${user.name}.`
      },
    },
  ],
})

async function emailFree(email: string, id?: string) {
  const [taken] = await db().select({ id: table.id }).from(table).where(eq(table.email, email))

  if (taken && taken.id !== id) throw new ActionValidationError({ email: ['Someone already has this email.'] })
}

async function notYourself(id: string, reason: string) {
  if ((await currentUser())?.id === id) refuse(reason)
}
