import * as z from 'zod'
import { Tags } from 'lucide-react'
import { defineResource, memorySource, perTenant } from '@rsc-kit/press'

export interface Category {
  id: number
  name: string
  slug: string
  visible: boolean
  color?: string
  picks?: { productId: number; note?: string }[]
  managerRole?: 'admin' | 'moderator' | 'user'
  managerId?: number
}

const form = z.object({
  name: z.string().min(2),
  slug: z.string().regex(/^[a-z0-9-]+$/, 'Lowercase letters, digits and dashes'),
  visible: z.boolean(),
  color: z.string().optional(),
  // Products shown first on the category's page: one row each, never twice.
  // A customer by role: customers page on the server, so the people of the
  // role picked are asked for as it changes - not every customer sent.
  managerRole: z.enum(['admin', 'moderator', 'user']).optional(),
  managerId: z.number().int().optional(),
  picks: z.array(z.object({ productId: z.number().int(), note: z.string().optional() })).optional(),
})

const COLORS = ['#b45309', '#eab308', '#1d4ed8', '#be185d']

const seed = (): Category[] =>
  [
    'Furniture',
    'Lighting',
    'Electronics',
    'Stationery',
    'Storage',
    'Decor',
    'Accessories',
    'Audio',
    'Cables',
    'Plants',
    'Seating',
    'Desks',
  ].map((name, index) => ({
    id: index + 1,
    name,
    slug: name.toLowerCase(),
    visible: index % 5 !== 4,
    color: COLORS[index % 5],
  }))

/**
 * Client mode: every row arrives once, and search, sort and paging happen in
 * the browser with no request. The table for data that stays small.
 */
export const categories = defineResource<Category>()({
  name: 'categories',
  key: 'id',
  title: 'name',
  icon: Tags,
  group: 'Catalogue',
  description: 'Loaded once and searched, sorted and paged in the browser: no request per keystroke.',
  mode: 'client',
  source: perTenant(() => memorySource(seed(), 'id', (id, values: z.infer<typeof form>) => ({ id, ...values }))),
  table: (col) => [
    col.text('name').searchable().sortable(),
    col.text('slug').searchable().sortable(),
    col.color('color'),
    col.boolean('visible').sortable(),
  ],
  form,
  // Typed as the name is, until someone edits it by hand.
  fields: {
    slug: { from: { field: 'name' }, prefix: '/shop/' },
    color: { type: 'color', description: 'Its label in the shop.' },
    managerId: {
      label: 'Manager',
      relation: 'customers',
      where: { role: 'managerRole' },
      visible: { when: 'managerRole' },
    },
    picks: { label: 'Staff picks', fields: { productId: { relation: 'products', unique: true } } },
  },
  perPage: 5,
  // Its products, under its form: products page on the server, so they are
  // found with their categoryId filter.
  related: [{ resource: 'products', by: 'categoryId' }],
  // New opens the form over the table, and a product's Category select gets a +.
  quickCreate: true,
})
