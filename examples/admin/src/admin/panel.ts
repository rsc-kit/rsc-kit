import { Settings } from 'lucide-react'
import * as z from 'zod'
import { memoryInstallations } from '@rsc-kit/press'
import { definePanel } from '@rsc-kit/press/admin'
import { shadcn } from '@rsc-kit/press/shadcn'
import { auditLog } from './plugins/audit-log'
import { apiKeys } from './resources/api-keys'
import { categories } from './resources/categories'
import { customers } from './resources/customers'
import { messages } from './resources/messages'
import { products } from './resources/products'
import { site } from '@/site/pages'
import { chooseTeam, createTeam, currentTeam, currentUser, teams, updateTeam, zoneOf } from './session'

export const panel = definePanel({
  path: '/admin',
  title: 'Admin',
  theme: shadcn,
  resources: [products, categories, customers, messages, apiKeys, site.resource],
  // The panel has no login of its own: it asks the app's.
  authorize: async () => (await currentUser()) !== null,
  user: currentUser,
  signOut: () => {},
  tenancy: {
    label: 'Teams',
    tenants: () => teams,
    current: currentTeam,
    switch: chooseTeam,
    // New team in the switcher, at a page of the app's own outside the panel.
    register: {
      path: '/teams/new',
      form: z.object({ name: z.string().min(2), description: z.string().optional() }),
      create: ({ name, description }) => createTeam(name, description),
    },
    // Team settings in the switcher, at /admin/tenant.
    profile: {
      form: z.object({ name: z.string().min(2), description: z.string().optional() }),
      values: (team) => ({ name: team.name, description: team.description ?? '' }),
      update: (team, values) => updateTeam(team.id, values),
    },
  },
  // Each team's dates on its own clock.
  timeZone: ({ tenant }) => zoneOf(tenant),
  // Pages of the app's own under src/app/admin, linked after the resources.
  nav: [{ label: 'Settings', href: 'settings', icon: Settings }],
  plugins: [auditLog()],
  // Plugins installed from /admin/plugins while the app runs. Kept in memory
  // here; a real app keeps them in its database, the secret encrypted. Only
  // localhost is allowed, for the demo plugin this example serves: by default
  // a panel calls https to public names only.
  installs: { store: memoryInstallations(), allow: (url) => url.hostname === 'localhost' },
})
