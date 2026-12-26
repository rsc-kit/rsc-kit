import { asc, eq } from 'drizzle-orm'
import { Suspense } from 'react'
import { connection } from '@rsc-kit/core/request'
import Link from '@rsc-kit/core/Link'
import { db, products } from '@/lib/database'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

/** The shop's front: the heading is stored by the build, the products are read on each visit. */
export default function HomePage() {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-10 px-6 py-12">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">__NAME__</h1>
        <Link
          href="/admin"
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          Open the admin
        </Link>
      </header>
      <Suspense fallback={<p className="text-muted-foreground">Loading products…</p>}>
        <Products />
      </Suspense>
    </main>
  )
}

async function Products() {
  await connection()

  const active = await db().select().from(products).where(eq(products.status, 'active')).orderBy(asc(products.name))

  if (active.length === 0) {
    return <p className="text-muted-foreground">No active products yet. Publish one in the admin and it is here.</p>
  }

  return (
    <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {active.map((product) => (
        <li key={product.id} className="flex flex-col overflow-hidden rounded-xl border bg-card">
          {product.photo ? (
            <img src={product.photo} alt="" className="aspect-4/3 w-full object-cover" />
          ) : (
            <div aria-hidden className="grid aspect-4/3 place-items-center bg-muted text-4xl text-muted-foreground">
              {product.name.charAt(0)}
            </div>
          )}
          <div className="flex items-baseline justify-between gap-4 p-4">
            <h2 className="font-medium">{product.name}</h2>
            <p className="text-muted-foreground tabular-nums">{money.format(product.price)}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}
