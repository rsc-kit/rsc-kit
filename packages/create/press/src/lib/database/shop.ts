import { index, integer, numeric, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// The sample shop: what the admin panel's resources list and save. Change it,
// or delete it with src/admin/resources and start on your own.

const id = () => integer().primaryKey({ autoIncrement: true })

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())

export const categories = sqliteTable('categories', {
  id: id(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  description: text(),
  visible: integer({ mode: 'boolean' }).notNull().default(true),
})

export const products = sqliteTable(
  'products',
  {
    id: id(),
    name: text().notNull(),
    sku: text().notNull().unique(),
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
  (table) => [index('products_category_id').on(table.categoryId)],
)

export const customers = sqliteTable('customers', {
  id: id(),
  name: text().notNull(),
  email: text().notNull().unique(),
  phone: text(),
  city: text(),
  notes: text(),
  createdAt: createdAt(),
})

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
    number: text().notNull().unique(),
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
  (table) => [index('orders_customer_id').on(table.customerId), index('orders_created_at').on(table.createdAt)],
)
