import { KeyRound, RotateCw } from 'lucide-react'
import * as z from 'zod'
import { defineResource, memorySource, showOnce } from '@rsc-kit/press'

/** Only what may be read again is kept: the key's last four, never the key. */
export interface ApiKey {
  id: number
  name: string
  lastFour: string
  scopes: Scope[]
}

const SCOPES = ['products.read', 'products.write', 'customers.read', 'customers.write'] as const

type Scope = (typeof SCOPES)[number]

const form = z.object({ name: z.string().min(2), scopes: z.array(z.enum(SCOPES)).min(1, 'Pick at least one') })

/** A new key. A real app keeps its hash too, to know the key when it is used. */
function newKey() {
  const key = `sk_test_${crypto.randomUUID().replaceAll('-', '')}`

  return { key, lastFour: key.slice(-4) }
}

const store = memorySource<ApiKey, z.infer<typeof form> & { lastFour?: string }>(
  [{ id: 1, name: 'Website', lastFour: '4f2a', scopes: ['products.read'] }],
  'id',
  (id, { name, scopes, lastFour = '' }) => ({ id, name, scopes, lastFour }),
)

export const apiKeys = defineResource<ApiKey>()({
  name: 'api-keys',
  label: 'API keys',
  singular: 'API key',
  key: 'id',
  title: 'name',
  icon: KeyRound,
  description: 'Each key is shown once, when it is made: only its last four are kept.',
  source: {
    ...store,
    async create(values, context) {
      const { key, lastFour } = newKey()
      const row = await store.create({ ...values, lastFour }, context)

      return { ...row, ...showOnce({ title: 'Your new API key', values: { 'Secret key': key } }) }
    },
  },
  table: (col) => [col.text('name').searchable(), col.text('lastFour').label('Ends in')],
  form,
  fields: {
    // Every choice in sight, each heading with a box of its own.
    scopes: {
      type: 'checkboxes',
      label: 'What it may do',
      options: [
        { value: 'products.read', label: 'Read products', group: 'Products' },
        {
          value: 'products.write',
          label: 'Write products',
          group: 'Products',
          description: 'Create, change and delete them.',
        },
        { value: 'customers.read', label: 'Read customers', group: 'Customers' },
        {
          value: 'customers.write',
          label: 'Write customers',
          group: 'Customers',
          description: 'Create, change and delete them.',
        },
      ],
    },
  },
  rowActions: [
    {
      name: 'roll',
      label: 'Roll',
      icon: RotateCw,
      done: 'rolled',
      destructive: true,
      confirm: 'Whatever uses the old key stops working.',
      run: async (row, context) => {
        const { key, lastFour } = newKey()

        await store.update(String(row.id), { name: row.name, scopes: row.scopes, lastFour }, context)

        return showOnce({ title: 'Your new API key', values: { 'Secret key': key } })
      },
    },
  ],
})
