import { eq } from 'drizzle-orm'
import { Contact } from 'lucide-react'
import * as z from 'zod'
import { refuse } from '@rsc-kit/core/action'
import { defineResource } from '@rsc-kit/press'
import { customers as table, db, orders } from '@/lib/database'
import { tableSource } from '../source'

type Customer = typeof table.$inferSelect

const form = z.object({
  name: z.string().min(2, 'At least two characters'),
  email: z.email(),
  phone: z.string().optional(),
  city: z.string().optional(),
  notes: z.string().max(1000).optional(),
})

const source = tableSource<typeof table, z.infer<typeof form>>(table)

export const customers = defineResource<Customer>()({
  name: 'customers',
  key: 'id',
  title: 'name',
  icon: Contact,
  description: 'Who has bought something.',
  source: {
    ...source,
    async delete(id, context) {
      const placed = await db().$count(orders, eq(orders.customerId, Number(id)))

      if (placed > 0) refuse(`This customer has ${placed === 1 ? 'an order' : `${placed} orders`}, so they are kept.`)

      return source.delete(id, context)
    },
  },
  table: (col) => [
    col.text('name').searchable().sortable(),
    col.text('email').searchable(),
    col.text('phone').hidden(),
    col.text('city').sortable(),
    col.date('createdAt').label('Since').sortable(),
  ],
  filters: [
    { key: 'city', type: 'text' },
    { key: 'createdAt', type: 'dateRange', label: 'Since' },
  ],
  form,
  fields: { notes: { type: 'textarea', description: 'Only seen here.' } },
  quickCreate: true,
  export: true,
})
