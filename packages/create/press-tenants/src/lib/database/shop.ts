import { index, integer, numeric, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { organizations } from './schema'

// The sample shop: what the admin panel's resources list and save. Change it,
// or delete it with src/admin/resources and start on your own.
//
// Every table has an organizationId, and what must be unique is unique in a
// team: two of them may both sell a LMP-001.

const id = () => integer().primaryKey({ autoIncrement: true })

/** Whose row it is. */
const organizationId = () =>
  text('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' })

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())

export const categories = sqliteTable(
  'categories',
  {
    id: id(),
    organizationId: organizationId(),
    name: text().notNull(),
    slug: text().notNull(),
    description: text(),
    visible: integer({ mode: 'boolean' }).notNull().default(true),
  },
  (table) => [uniqueIndex('categories_organization_id_slug').on(table.organizationId, table.slug)],
)

export const products = sqliteTable(
  'products',
  {
    id: id(),
    organizationId: organizationId(),
    name: text().notNull(),
    sku: text().notNull(),
    description: text(),
    photo: text(),
    price: numeric({ mode: 'number' }).notNull(),
    stock: integer().notNull().default(0),
    status: text({ enum: ['draft', 'active', 'archived'] })
      .notNull()
      .default('draft'),
    featured: integer({ mode: 'boolean' }).notNull().default(false),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('products_organization_id_sku').on(table.organizationId, table.sku),
    index('products_category_id').on(table.categoryId),
  ],
)

export const customers = sqliteTable(
  'customers',
  {
    id: id(),
    organizationId: organizationId(),
    name: text().notNull(),
    email: text().notNull(),
    phone: text(),
    city: text(),
    notes: text(),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex('customers_organization_id_email').on(table.organizationId, table.email)],
)

/** One line of an order. The price is what it was sold for, whatever the product costs today. */
export interface OrderItem {
  productId: number
  quantity: number
  price: number
}

export const orders = sqliteTable(
  'orders',
  {
    id: id(),
    organizationId: organizationId(),
    number: text().notNull(),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id),
    status: text({ enum: ['pending', 'paid', 'shipped', 'delivered', 'cancelled'] })
      .notNull()
      .default('pending'),
    items: text({ mode: 'json' }).$type<OrderItem[]>().notNull(),
    total: numeric({ mode: 'number' }).notNull(),
    carrier: text(),
    tracking: text(),
    notes: text(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('orders_organization_id_number').on(table.organizationId, table.number),
    index('orders_customer_id').on(table.customerId),
    index('orders_created_at').on(table.organizationId, table.createdAt),
  ],
)
