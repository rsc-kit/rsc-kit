import { createAccessControl } from 'better-auth/plugins/access'
import { adminAc, defaultStatements, ownerAc } from 'better-auth/plugins/organization/access'

/** What the panel asks about a resource: `action` is its row, bulk and page actions. */
const everything = ['view', 'create', 'update', 'delete', 'export', 'action'] as const

/**
 * Every resource in panel.ts, by its name, and what can be done to it. One not
 * named here is refused loudly: add a screen, and say who may use it.
 *
 * Better Auth's own statements come first: `member` and `invitation` are what
 * the Team page asks before it invites, changes or removes someone.
 */
export const ac = createAccessControl({
  ...defaultStatements,
  products: everything,
  categories: everything,
  orders: everything,
  customers: everything,
})

/** Who may do what, from the most to the least. Better Auth is given these too - see src/lib/auth.ts. */
export const roles = {
  // Whoever made the team. Only an owner makes another one.
  owner: ac.newRole({
    ...ownerAc.statements,
    products: everything,
    categories: everything,
    orders: everything,
    customers: everything,
  }),
  // The same, and never over an owner.
  admin: ac.newRole({
    ...adminAc.statements,
    products: everything,
    categories: everything,
    orders: everything,
    customers: everything,
  }),
  editor: ac.newRole({
    products: everything,
    categories: everything,
    orders: everything,
    customers: everything,
  }),
  viewer: ac.newRole({
    products: ['view', 'export'],
    categories: ['view', 'export'],
    orders: ['view', 'export'],
    customers: ['view', 'export'],
  }),
}

/** Asked before every page, save, delete and action: may someone with this role do it? */
export function may(role: string | null, ask: { resource: string; operation: string }): boolean {
  if (!(ask.resource in ac.statements)) throw new Error(`Say who may use ${ask.resource} in src/admin/roles.ts`)

  const held = roles[role as keyof typeof roles] as (typeof roles)['owner'] | undefined

  return held?.authorize({ [ask.resource]: [ask.operation] }).success ?? false
}
