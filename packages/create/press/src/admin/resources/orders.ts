import { Ban, PackageCheck, ShoppingCart, Truck } from 'lucide-react'
import * as z from 'zod'
import { refuse } from '@rsc-kit/core/action'
import { defineResource, type SourceContext } from '@rsc-kit/press'
import { orders as table } from '@/lib/database'
import { tableSource } from '../source'

type Order = typeof table.$inferSelect

const form = z.object({
  customerId: z.number().int(),
  status: z.enum(['pending', 'paid', 'shipped', 'delivered', 'cancelled']),
  items: z
    .array(
      z.object({
        productId: z.number().int(),
        quantity: z.number().int().min(1),
        price: z.number().min(0),
      }),
    )
    .min(1, 'An order has at least one product'),
  notes: z.string().max(1000).optional(),
})

type Values = z.infer<typeof form>

const source = tableSource<typeof table>(table)

/** In cents while it is added up, so 0.1 + 0.2 is 0.3. */
const totalOf = (items: Values['items']) =>
  items.reduce((sum, { price, quantity }) => sum + Math.round(price * 100) * quantity, 0) / 100

export const orders = defineResource<Order>()({
  name: 'orders',
  key: 'id',
  title: 'number',
  icon: ShoppingCart,
  description: 'Ship and cancel are in each row’s menu.',
  source: {
    ...source,
    // The number and the total are worked out here, not typed.
    create: (values: Values, context) =>
      source.create(
        { ...values, total: totalOf(values.items), number: `#${crypto.randomUUID().slice(0, 6).toUpperCase()}` },
        context,
      ),
    async update(id, values: Values, context) {
      await source.set([id], { ...values, total: totalOf(values.items) }, context)

      return (await source.find(id, context))!
    },
  },
  table: (col) => [
    col.text('number').searchable().sortable(),
    col.relation('customerId', 'customers'),
    col.badge('status'),
    col.money('total').sortable(),
    col.text('tracking').searchable().hidden(),
    col.date('createdAt').label('Placed').sortable(),
  ],
  filters: ['status', { key: 'createdAt', type: 'dateRange', label: 'Placed' }],
  form,
  fields: {
    customerId: { relation: 'customers' },
    items: { label: 'Products', fields: { productId: { relation: 'products', unique: true } } },
    notes: { type: 'textarea' },
  },
  rowActions: [
    {
      name: 'ship',
      label: 'Ship',
      icon: Truck,
      done: 'shipped',
      when: (order: Order) => order.status === 'paid',
      // Asked in a sheet before it runs, and checked like any form.
      input: z.object({
        carrier: z.enum(['DHL', 'FedEx', 'UPS', 'USPS']),
        tracking: z.string().min(4, 'The number on the label'),
      }),
      describe: (order: Order) => `Order ${order.number}, $${order.total.toFixed(2)}`,
      async run(order: Order, context, { carrier, tracking }: { carrier: string; tracking: string }) {
        await source.set([order.id], { status: 'shipped', carrier, tracking }, context)
      },
    },
    {
      name: 'cancel',
      label: 'Cancel order',
      icon: Ban,
      done: 'cancelled',
      destructive: true,
      confirm: 'The customer is not told, and nothing is refunded.',
      when: (order: Order) => order.status === 'pending' || order.status === 'paid',
      async run(order: Order, context) {
        await source.set([order.id], { status: 'cancelled' }, context)
      },
    },
  ],
  bulkActions: [
    {
      name: 'deliver',
      label: 'Mark as delivered',
      icon: PackageCheck,
      done: 'delivered',
      async run(rows: Order[], context: SourceContext) {
        const early = rows.find((order) => order.status !== 'shipped')

        if (early) refuse(`${early.number} has not been shipped.`)

        const ids = rows.map((order) => order.id)

        await source.set(ids, { status: 'delivered' }, context)
      },
    },
  ],
  export: true,
})
