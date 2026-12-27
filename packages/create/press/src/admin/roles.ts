import { createAccessControl } from 'better-auth/plugins/access'
import { adminAc, defaultStatements } from 'better-auth/plugins/admin/access'

/** What the panel asks about a resource: `action` is its row, bulk and page actions. */
const everything = ['view', 'create', 'update', 'delete', 'export', 'action'] as const

/**
 * Every resource in panel.ts, by its name, and what can be done to it. One not
 * named here is refused loudly: add a screen, and say who may use it.
 *
 * Better Auth's own statements come first: `user` and `session` are what its
 * admin plugin asks before it adds, suspends or signs out a person. `users`,
 * below them, is the panel's screen for that.
 */
export const ac = createAccessControl({
  ...defaultStatements,
  products: everything,
  categories: everything,
  orders: everything,
  customers: everything,
  users: everything,
})

/** From the least to the most: the order the form offers them in. */
export const ROLES = ['viewer', 'editor', 'admin'] as const

/** Who may do what. Better Auth is given these too - see src/lib/auth.ts. */
export const roles = {
  viewer: ac.newRole({
    products: ['view', 'export'],
    categories: ['view', 'export'],
    orders: ['view', 'export'],
    customers: ['view', 'export'],
  }),
  editor: ac.newRole({
    products: everything,
    categories: everything,
    orders: everything,
    customers: everything,
  }),
  admin: ac.newRole({
    ...adminAc.statements,
    products: everything,
    categories: everything,
    orders: everything,
    customers: everything,
    users: everything,
  }),
}

/** Asked before every page, save, delete and action: may someone with this role do it? */
export function may(role: string | null | undefined, ask: { resource: string; operation: string }): boolean {
  if (!(ask.resource in ac.statements)) throw new Error(`Say who may use ${ask.resource} in src/admin/roles.ts`)

  const held = roles[role as keyof typeof roles] as (typeof roles)['admin'] | undefined

  return held?.authorize({ [ask.resource]: [ask.operation] }).success ?? false
}
