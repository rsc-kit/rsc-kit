import type { Role } from '@/lib/users'

type Ask = { resource: string; operation: string }

/**
 * Who may do what, asked before every page, save, delete and action. An admin
 * may do anything, an editor anything but manage users, and a viewer only
 * looks and exports.
 */
export function may(role: Role, ask: Ask): boolean {
  if (role === 'admin') return true
  if (ask.resource === 'users') return false

  return role === 'editor' || ask.operation === 'view' || ask.operation === 'export'
}
