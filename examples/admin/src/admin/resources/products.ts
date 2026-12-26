import * as z from 'zod'
import { Archive, ArchiveRestore, Eye, Package } from 'lucide-react'
import { defineResource, memorySource, perTenant } from '@rsc-kit/press'
import type { SourceContext } from '@rsc-kit/press'
import { inlineStorage } from '@/storage'
import { SpecsEditor, type Specs } from '../fields/specs-editor'

export interface Product {
  id: number
  name: string
  sku: string
  price: number
  stock: number
  status: 'draft' | 'active' | 'archived'
  featured: boolean
  categoryId: number
  buyerId?: number
  tags: ('new' | 'sale' | 'gift')[]
  description?: string
  photo?: string | null
  launchesAt?: string
  shipsFrom?: { street: string; city: string; postcode?: string; country: 'us' | 'jm' | 'de' } | null
  specs?: Specs
  tiers?: { from: number; price: number; discounted: boolean; note?: string }[]
}

const form = z.object({
  name: z.string().min(2, 'At least two characters'),
  sku: z.string().regex(/^[A-Z]{3}-\d{3}$/, 'Like ABC-123'),
  price: z.number().positive('More than zero'),
  stock: z.number().int().min(0),
  status: z.enum(['draft', 'active', 'archived']),
  featured: z.boolean(),
  categoryId: z.number().int(),
  // Two hundred customers: more than a select holds, so this field searches.
  buyerId: z.number().int().optional(),
  // A select of several: each pick saved in the array.
  tags: z.array(z.enum(['new', 'sale', 'gift'])),
  description: z.string().max(500).optional(),
  photo: z.string().nullable().optional(),
  // A date and time, in the team's own zone: see timeZone in panel.ts.
  launchesAt: z.iso.datetime().optional(),
  // An object: its fields under one heading, saved as one. Null while none of it is filled in.
  shipsFrom: z
    .object({
      street: z.string().min(3, 'At least three characters'),
      city: z.string().min(1),
      postcode: z.string().optional(),
      country: z.enum(['us', 'jm', 'de']),
    })
    .nullable()
    .optional(),
  specs: z.array(z.object({ label: z.string().min(1, 'Name it'), value: z.string() })).optional(),
  // A list of text: a lines field, from the schema alone.
  highlights: z.array(z.string().max(40, 'Forty characters at most')).max(6).optional(),
  // Names and values of the editor's own: a keyvalue field, from the schema alone.
  metadata: z.record(z.string(), z.string().max(200)).optional(),
  // A list field: rows press draws itself, each with these fields.
  tiers: z
    .array(
      z.object({
        from: z.number().int().min(2, 'From two up'),
        price: z.number().positive('More than zero'),
        discounted: z.boolean(),
        note: z.string().optional(),
      }),
    )
    .optional(),
})

const names = [
  'Desk lamp',
  'Standing desk',
  'Office chair',
  'Monitor arm',
  'Keyboard',
  'Mouse',
  'Webcam',
  'Headphones',
  'Notebook',
  'Pen set',
  'Bookshelf',
  'Plant pot',
  'Cable tray',
  'Footrest',
  'Whiteboard',
  'Coat rack',
  'Desk mat',
  'USB hub',
  'Speaker',
  'Wall clock',
]
const statuses = ['draft', 'active', 'archived'] as const

/** Each team starts with its own catalogue, so switching teams shows a different table. */
function seed(team: string): Product[] {
  const offset = team.length

  return names.slice(0, 12 + (offset % 8)).map((name, index) => ({
    id: index + 1,
    name: `${name}`,
    sku: `${team.slice(0, 3).toUpperCase()}-${String(100 + index * 7).padStart(3, '0')}`,
    price: Math.round((19 + ((index * 37 + offset * 11) % 480)) * 100) / 100,
    stock: (index * 13 + offset) % 60,
    status: statuses[(index + offset) % 3]!,
    featured: index % 4 === 0,
    categoryId: (index % 12) + 1,
    tags: index % 3 === 0 ? ['new', 'sale'] : [],
    launchesAt: new Date(Date.UTC(2026, 11, 1 + index, 2)).toISOString(),
  }))
}

/**
 * Server mode: each search, filter, sort and page is a request, and the
 * source returns one page. The table for data that grows.
 */
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export const products = defineResource<Product>()({
  name: 'products',
  key: 'id',
  title: 'name',
  icon: Package,
  group: 'Catalogue',
  deleteConfirm: 'Its volume prices go with it. Past orders keep what was paid.',
  description: 'Searched, sorted and paged on the server: each change is a request for one page.',
  // A copy's SKU is typed fresh: two products never share one.
  duplicate: { except: ['sku'] },
  source: perTenant((team) =>
    memorySource(seed(team), 'id', (id, values: z.infer<typeof form>) => ({ id, ...values })),
  ),
  table: (col) => [
    col.text('name').searchable().sortable(),
    col.text('sku').label('SKU').searchable(),
    col.money('price').sortable(),
    col.text('stock').sortable(),
    col.badge('status'),
    col.relation('categoryId', 'categories'),
    col.text('tags'),
    col.date('launchesAt').label('Launches').sortable(),
    col.boolean('featured').hidden(),
  ],
  filters: [
    'status',
    { key: 'categoryId', type: 'relation' },
    { key: 'buyerId', type: 'relation' },
    { key: 'launchesAt', type: 'dateRange' },
  ],
  // An archived product is kept as it was: its page is there to read, and
  // Restore is what opens it for editing again.
  can: { update: (_, product) => product.status !== 'archived' },
  view: {
    show: (col) => [
      col.text('name'),
      col.text('sku').label('SKU'),
      col.money('price'),
      col.text('stock'),
      col.badge('status'),
      col.relation('categoryId', 'categories'),
      col.text('description'),
    ],
  },
  rowActions: [
    {
      name: 'restore',
      label: 'Restore',
      icon: ArchiveRestore,
      done: 'restored',
      when: (product) => product.status === 'archived',
      run: (product, context) => setStatus([product], 'draft', context),
    },
    {
      name: 'archive',
      label: 'Archive',
      icon: Archive,
      done: 'archived',
      when: (product) => product.status !== 'archived',
      run: (product, context) => setStatus([product], 'archived', context),
    },
  ],
  form,
  fields: {
    price: { type: 'money', currency: 'USD' },
    categoryId: { relation: 'categories' },
    buyerId: { label: 'Buyer', relation: 'customers' },
    // Conditions on other fields, applied as the visitor types and again on save.
    description: {
      type: 'textarea',
      description: 'Shown on the product page. Up to 500 characters.',
      required: { when: 'featured' },
    },
    featured: { disabled: { when: 'status', is: 'archived' } },
    photo: { type: 'image', storage: inlineStorage, maxSize: 1024 * 1024, fromUrl: true },
    tiers: {
      label: 'Volume prices',
      description: 'A lower price from a quantity up.',
      fields: { note: { visible: { when: 'discounted' } } },
    },
    shipsFrom: {
      description: 'Left empty, it ships from the main warehouse.',
      fields: {
        postcode: { visible: { when: 'country', not: 'jm' } },
        country: {
          options: [
            { value: 'us', label: 'United States' },
            { value: 'jm', label: 'Jamaica' },
            { value: 'de', label: 'Germany' },
          ],
        },
      },
    },
    specs: {
      type: 'custom',
      component: SpecsEditor,
      // Loaded on the server as the form is drawn, and handed to the component.
      data: ({ record }) => ({ labels: record ? ['Material', 'Width', 'Weight', 'Colour'] : ['Material', 'Width'] }),
      layout: 'full',
      description: "Rows of a label and a value, edited in a component of the app's own.",
    },
  },
  // Beside the form, worked out on the server from what is typed so far and never saved.
  summary: ({ values }) => {
    const { price, stock } = values

    return typeof price === 'number' && typeof stock === 'number' ? `Stock worth ${usd.format(price * stock)}` : null
  },
  // Headings over the form: a card each, and what is about the product rather than in it beside them.
  sections: [
    { title: 'Details', fields: ['name', 'description', 'photo'] },
    {
      title: 'Inventory',
      description: 'What it costs and how many are left.',
      fields: ['sku', 'price', 'stock', 'categoryId', 'buyerId'],
      columns: 2,
    },
    { title: 'Shipping', fields: ['shipsFrom'], columns: 2 },
    { title: 'Volume prices', fields: ['tiers'] },
    { title: 'Visibility', fields: ['status', 'launchesAt', 'featured', 'tags'], aside: true },
  ],
  // The create page one section at a time; the edit page stays as above.
  steps: true,
  perPage: 8,
  // Ticked rows, changed together. Each is the row the source found for this
  // team, so an id posted by hand from another team never arrives here.
  bulkActions: [
    {
      name: 'publish',
      label: 'Publish',
      icon: Eye,
      done: 'published',
      run: (rows, context) => setStatus(rows, 'active', context),
    },
    {
      name: 'archive',
      label: 'Archive',
      icon: Archive,
      done: 'archived',
      destructive: true,
      run: (rows, context) => setStatus(rows, 'archived', context),
    },
  ],
})

/** What an app would do in its database: each row saved with its new status. */
async function setStatus(rows: Product[], status: Product['status'], context: SourceContext) {
  await Promise.all(rows.map(({ id, ...row }) => products.source.update(String(id), { ...row, status }, context)))
}
