import { memoryStore } from '@rsc-kit/core/rate-limit'
import { definePanel } from '@rsc-kit/press/admin'
import { shadcn } from '@rsc-kit/press/shadcn'
import { auth, roleIn } from '@/lib/auth'
import { shop } from './plugins/shop'
import { categories } from './resources/categories'
import { customers } from './resources/customers'
import { orders } from './resources/orders'
import { products } from './resources/products'
import { may } from './roles'

/** The admin panel at /admin. Its pages are the one-line files in src/app/admin. */
export const panel = definePanel({
  path: '/admin',
  title: '__NAME__',
  theme: shadcn,
  // The sidebar, in this order.
  resources: [products, categories, orders, customers],
  // Signing in is Better Auth's; the login page is the panel's.
  auth,
  // Anyone may make an account. It is in no team until it makes one or is invited.
  register: true,
  // Their own name and password, and where they are signed in, at /admin/profile.
  profile: true,
  // Counted in this server's memory. Several servers, or Cloudflare Workers, need a store they share.
  signInLimit: { store: memoryStore() },
  // Whose records it shows: the visitor's organizations, one at a time. Every
  // source is handed the current one as context.tenant - see source.ts.
  tenancy: {
    label: 'Teams',
    register: { path: '/teams/new', title: 'New team' },
    profile: {},
  },
  // Members, their roles and invitations, at /admin/team.
  team: { invitation: '/invite' },
  // Press has checked by now that the team is one of theirs. This is what their role in it may do.
  authorize: async (_params, ask) => !ask || (!!ask.tenant && may(await roleIn(ask.tenant.id), ask)),
  // The dashboard's cards.
  plugins: [shop],
})
