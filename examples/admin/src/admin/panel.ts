import { Settings } from 'lucide-react'
import { memoryInstallations } from '@rsc-kit/press'
import { definePanel } from '@rsc-kit/press/admin'
import { shadcn } from '@rsc-kit/press/shadcn'
import { auditLog } from './plugins/audit-log'
import { categories } from './resources/categories'
import { customers } from './resources/customers'
import { messages } from './resources/messages'
import { products } from './resources/products'
import { site } from '@/site/pages'
import { chooseTeam, currentTeam, currentUser, teams } from './session'

export const panel = definePanel({
  path: '/admin',
  title: 'Admin',
  theme: shadcn,
  resources: [products, categories, customers, messages, site.resource],
  // The panel has no login of its own: it asks the app's.
  authorize: async () => (await currentUser()) !== null,
  user: currentUser,
  signOut: () => {},
  tenancy: { label: 'Teams', tenants: () => teams, current: currentTeam, switch: chooseTeam },
  // Pages of the app's own under src/app/admin, linked after the resources.
  nav: [{ label: 'Settings', href: 'settings', icon: Settings }],
  plugins: [auditLog()],
  // Plugins installed from /admin/plugins while the app runs. Kept in memory
  // here; a real app keeps them in its database, the secret encrypted. Only
  // localhost is allowed, for the demo plugin this example serves: by default
  // a panel calls https to public names only.
  installs: { store: memoryInstallations(), allow: (url) => url.hostname === 'localhost' },
})
