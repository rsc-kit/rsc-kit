import { memoryStore } from '@rsc-kit/core/rate-limit'
import { definePanel } from '@rsc-kit/press/admin'
import { shadcn } from '@rsc-kit/press/shadcn'
import { auth, currentUser } from '@/lib/auth'
import { shop } from './plugins/shop'
import { categories } from './resources/categories'
import { customers } from './resources/customers'
import { orders } from './resources/orders'
import { products } from './resources/products'
import { users } from './resources/users'
import { may } from './roles'

/** The admin panel at /admin. Its pages are the one-line files in src/app/admin. */
export const panel = definePanel({
  path: '/admin',
  title: '__NAME__',
  theme: shadcn,
  // The sidebar, in this order.
  resources: [products, categories, orders, customers, users],
  // Signing in is Better Auth's; the login page is the panel's.
  auth,
  // Their own name and password, and where they are signed in, at /admin/profile.
  profile: true,
  // Counted in this server's memory. Several servers, or Cloudflare Workers, need a store they share.
  signInLimit: { store: memoryStore() },
  authorize: async (_params, ask) => {
    const user = await currentUser()

    return !!user && (!ask || may(user.role, ask))
  },
  // The dashboard's cards.
  plugins: [shop],
})
