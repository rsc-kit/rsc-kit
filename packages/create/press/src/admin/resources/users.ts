import { eq } from 'drizzle-orm'
import { UserCog } from 'lucide-react'
import * as z from 'zod'
import { ActionValidationError, refuse } from '@rsc-kit/core/action'
import { defineResource } from '@rsc-kit/press'
import { currentUser } from '@/lib/auth'
import { db, users as table } from '@/lib/database'
import { ROLES, createUser, setPassword } from '@/lib/users'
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

/** Who can sign in. Only an admin sees this - see roles.ts. */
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
    async create(values: Values) {
      await emailFree(values.email)

      return createUser(values)
    },
    async update(id, { password, ...values }: Partial<Values>, context) {
      if (values.email) await emailFree(values.email, id)
      if (values.role && values.role !== 'admin') await notYourself(id, 'You cannot take the admin role from yourself.')

      const user = await source.update(id, { ...values, updatedAt: new Date() } as never, context)

      if (password) await setPassword(id, password)

      return user
    },
    async delete(id, context) {
      await notYourself(id, 'You cannot delete yourself.')

      return source.delete(id, context)
    },
  },
  table: (col) => [
    col.text('name').searchable().sortable(),
    col.text('email').searchable(),
    col.badge('role'),
    col.date('createdAt').label('Added').sortable(),
  ],
  filters: ['role'],
  form,
  fields: {
    role: { description: 'An editor changes records, a viewer looks, and an admin also manages users.' },
    // Drawn as a password and never sent back: left empty on an edit, it stays as it is.
    password: { type: 'secret' },
  },
})

async function emailFree(email: string, id?: string) {
  const [taken] = await db().select({ id: table.id }).from(table).where(eq(table.email, email))

  if (taken && taken.id !== id) throw new ActionValidationError({ email: ['Someone already has this email.'] })
}

async function notYourself(id: string, reason: string) {
  if ((await currentUser())?.id === id) refuse(reason)
}
