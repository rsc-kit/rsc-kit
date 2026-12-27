import { Archive, Eye, Package } from 'lucide-react'
import * as z from 'zod'
import { defineResource, type SourceContext } from '@rsc-kit/press'
import { products as table } from '@/lib/database'
import { tableSource } from '../source'
import { uploads } from '../uploads'

type Product = typeof table.$inferSelect

const form = z.object({
  name: z.string().min(2, 'At least two characters'),
  sku: z.string().regex(/^[A-Z]{3}-\d{3}$/, 'Like ABC-123'),
  description: z.string().max(500).optional(),
  photo: z.string().nullable().optional(),
  price: z.number().positive('More than zero'),
  stock: z.number().int().min(0),
  status: z.enum(['draft', 'active', 'archived']),
  featured: z.boolean(),
  categoryId: z.number().int(),
})

const source = tableSource<typeof table, z.infer<typeof form>>(table)

export const products = defineResource<Product>()({
  name: 'products',
  key: 'id',
  title: 'name',
  icon: Package,
  description: 'What the shop sells.',
  source,
  table: (col) => [
    col.text('name').searchable().sortable(),
    col.text('sku').label('SKU').searchable(),
    col.relation('categoryId', 'categories'),
    col.money('price').sortable(),
    col.text('stock').sortable(),
    col.badge('status'),
    col.boolean('featured').hidden(),
    col.date('createdAt').label('Added').sortable().hidden(),
  ],
  filters: ['status', { key: 'categoryId', type: 'relation' }],
  form,
  fields: {
    sku: { label: 'SKU' },
    categoryId: { relation: 'categories' },
    photo: { type: 'image', storage: uploads, maxSize: 4 * 1024 * 1024 },
    // Only a featured product has to say something about itself.
    description: { type: 'textarea', required: { when: 'featured' } },
  },
  sections: [
    { title: 'Details', fields: ['name', 'categoryId', 'description', 'photo'] },
    { title: 'Price and stock', fields: ['sku', 'price', 'stock'], columns: 2 },
    { title: 'Visibility', description: 'Active products are on the home page.', fields: ['status', 'featured'] },
  ],
  bulkActions: [
    { name: 'publish', label: 'Publish', icon: Eye, done: 'published', run: setStatus('active') },
    { name: 'archive', label: 'Archive', icon: Archive, done: 'archived', run: setStatus('archived') },
  ],
  // The copy's SKU is typed again: two products never share one.
  duplicate: { except: ['sku'] },
  export: true,
})

function setStatus(status: Product['status']) {
  return (rows: Product[], context: SourceContext) =>
    source.set(
      rows.map((row) => row.id),
      { status },
      context,
    )
}
