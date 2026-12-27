import type { ComponentProps } from 'react'
import { and, desc, eq, gte, lt, ne } from 'drizzle-orm'
import Link from '@rsc-kit/core/Link'
import { definePlugin, type Widget } from '@rsc-kit/press'
import { roleIn } from '@/lib/auth'
import { customers, db, orders, products } from '@/lib/database'
import { may } from '../roles'
import { teamOf } from '../source'

const DAYS = 14
const LOW = 10

/** What press hands a card: the team whose dashboard it is on. */
type CardProps = ComponentProps<Widget['component']>

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const dayOf = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** Server components: the queries run here, and no JavaScript is sent for them. */
async function Sales({ tenant }: CardProps) {
  const days = Array.from({ length: DAYS }, (_, index) => {
    const day = new Date()

    day.setHours(0, 0, 0, 0)
    day.setDate(day.getDate() - (DAYS - 1 - index))

    return { label: dayOf(day), total: 0 }
  })
  const since = new Date()

  since.setHours(0, 0, 0, 0)
  since.setDate(since.getDate() - (DAYS - 1))

  const sold = await db()
    .select({ total: orders.total, at: orders.createdAt })
    .from(orders)
    .where(
      and(eq(orders.organizationId, teamOf({ tenant })), gte(orders.createdAt, since), ne(orders.status, 'cancelled')),
    )

  for (const { total, at } of sold) {
    const day = days.find(({ label }) => label === dayOf(at))

    if (day) day.total += total
  }

  const most = Math.max(...days.map(({ total }) => total), 1)
  const sum = days.reduce((all, { total }) => all + total, 0)

  return (
    <div className="flex flex-col gap-4">
      <p className="text-3xl font-semibold tabular-nums">{money.format(sum)}</p>
      <ol className="flex h-32 items-end gap-1.5">
        {days.map(({ label, total }) => (
          <li key={label} title={`${label}: ${money.format(total)}`} className="flex h-full flex-1 items-end">
            <span className="sr-only">
              {label}: {money.format(total)}
            </span>
            <span
              aria-hidden
              className="min-h-0.5 w-full rounded-sm bg-primary"
              style={{ height: `${(total / most) * 100}%` }}
            />
          </li>
        ))}
      </ol>
      <div aria-hidden className="flex justify-between text-xs text-muted-foreground">
        <span>{days[0]?.label}</span>
        <span>Today</span>
      </div>
    </div>
  )
}

async function LatestOrders({ tenant }: CardProps) {
  const latest = await db()
    .select({ id: orders.id, number: orders.number, total: orders.total, at: orders.createdAt, name: customers.name })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(eq(orders.organizationId, teamOf({ tenant })))
    .orderBy(desc(orders.createdAt))
    .limit(6)

  if (latest.length === 0) return <Nothing>No orders yet.</Nothing>

  return (
    <ul className="flex flex-col divide-y">
      {latest.map(({ id, number, total, at, name }) => (
        <li key={id} className="flex items-center justify-between gap-4 py-2 text-sm first:pt-0 last:pb-0">
          <span className="min-w-0 truncate">
            <span className="font-medium">{name}</span> <span className="text-muted-foreground">{number}</span>
          </span>
          <span className="flex shrink-0 gap-3 tabular-nums">
            <span className="text-muted-foreground">{dayOf(at)}</span>
            {money.format(total)}
          </span>
        </li>
      ))}
    </ul>
  )
}

async function LowStock({ tenant }: CardProps) {
  const team = teamOf({ tenant })
  const low = await db()
    .select({ id: products.id, name: products.name, stock: products.stock })
    .from(products)
    .where(and(eq(products.organizationId, team), eq(products.status, 'active'), lt(products.stock, LOW)))
    .orderBy(products.stock)
    .limit(6)

  if (low.length === 0) return <Nothing>Every product has {LOW} or more.</Nothing>

  // A viewer has no edit page to be sent to.
  const editable = may(await roleIn(team), { resource: 'products', operation: 'update' })

  return (
    <ul className="flex flex-col divide-y">
      {low.map(({ id, name, stock }) => (
        <li key={id} className="flex items-center justify-between gap-4 py-2 text-sm first:pt-0 last:pb-0">
          {editable ? (
            <Link href={`/admin/products/${id}`} className="min-w-0 truncate font-medium hover:underline">
              {name}
            </Link>
          ) : (
            <span className="min-w-0 truncate font-medium">{name}</span>
          )}
          <span className="shrink-0 text-muted-foreground tabular-nums">{stock === 0 ? 'None' : `${stock} left`}</span>
        </li>
      ))}
    </ul>
  )
}

const Nothing = ({ children }: { children: React.ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
)

/** A plugin adds cards to the dashboard; it can add resources and links too. */
export const shop = definePlugin({
  name: 'shop',
  widgets: [
    { title: 'Sales', description: `The last ${DAYS} days, without cancelled orders.`, component: Sales },
    { title: 'Latest orders', component: LatestOrders },
    { title: 'Low stock', description: `Active products with fewer than ${LOW}.`, component: LowStock },
  ],
})
