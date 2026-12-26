import { eq } from 'drizzle-orm'
import { Tags } from 'lucide-react'
import * as z from 'zod'
import { refuse } from '@rsc-kit/core/action'
import { defineResource } from '@rsc-kit/press'
import { categories as table, db, products } from '@/lib/database'
import { tableSource } from '../source'

type Category = typeof table.$inferSelect

const form = z.object({
  name: z.string().min(2, 'At least two characters'),
  slug: z.string().regex(/^[a-z0-9-]+$/, 'Lowercase letters, digits and dashes'),
  description: z.string().max(300).optional(),
  visible: z.boolean().default(true),
})

const source = tableSource<typeof table, z.infer<typeof form>>(table)

export const categories = defineResource<Category>()({
  name: 'categories',
  key: 'id',
  title: 'name',
  icon: Tags,
  description: 'Few rows, so the browser has them all: searching and sorting ask the server for nothing.',
  mode: 'client',
  source: {
    ...source,
    // The reason is shown to whoever pressed Delete.
    async delete(id, context) {
      const used = await db().$count(products, eq(products.categoryId, Number(id)))

      if (used > 0) refuse(`${used === 1 ? 'A product is' : `${used} products are`} in this category. Move them first.`)

      return source.delete(id, context)
    },
  },
  table: (col) => [
    col.text('name').searchable().sortable(),
    col.text('slug').searchable(),
    col.boolean('visible').sortable(),
  ],
  form,
  fields: {
    // Typed as the name is, until it is edited by hand.
    slug: { from: { field: 'name' } },
    description: { type: 'textarea' },
  },
  // New opens in a sheet, and a product's Category gets a + beside it.
  quickCreate: true,
})
