import * as z from 'zod'
import { Tags } from 'lucide-react'
import { defineResource, memorySource, perTenant } from '@rsc-kit/press'

export interface Category {
  id: number
  name: string
  slug: string
  visible: boolean
  picks?: { productId: number; note?: string }[]
}

const form = z.object({
  name: z.string().min(2),
  slug: z.string().regex(/^[a-z0-9-]+$/, 'Lowercase letters, digits and dashes'),
  visible: z.boolean(),
  // Products shown first on the category's page: one row each, never twice.
  picks: z.array(z.object({ productId: z.number().int(), note: z.string().optional() })).optional(),
})

const seed = (): Category[] =>
  ['Furniture', 'Lighting', 'Electronics', 'Stationery', 'Storage', 'Decor', 'Accessories', 'Audio', 'Cables', 'Plants', 'Seating', 'Desks'].map(
    (name, index) => ({ id: index + 1, name, slug: name.toLowerCase(), visible: index % 5 !== 4 }),
  )

/**
 * Client mode: every row arrives once, and search, sort and paging happen in
 * the browser with no request. The table for data that stays small.
 */
export const categories = defineResource<Category>()({
  name: 'categories',
  key: 'id',
  title: 'name',
  icon: Tags,
  description: 'Loaded once and searched, sorted and paged in the browser: no request per keystroke.',
  mode: 'client',
  source: perTenant(() => memorySource(seed(), 'id', (id, values: z.infer<typeof form>) => ({ id, ...values }))),
  table: (col) => [col.text('name').searchable().sortable(), col.text('slug').searchable().sortable(), col.boolean('visible').sortable()],
  form,
  // Typed as the name is, until someone edits it by hand.
  fields: {
    slug: { from: { field: 'name' } },
    picks: { label: 'Staff picks', fields: { productId: { relation: 'products', unique: true } } },
  },
  perPage: 5,
})
