import { and, asc, desc, eq } from 'drizzle-orm'
import { ArrowDown, ArrowRight, Image, Tag, Truck } from 'lucide-react'
import { Suspense } from 'react'
import Link from '@rsc-kit/core/Link'
import { connection } from '@rsc-kit/core/request'
import { ProductCard } from '@/components/product-card'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { categories, db, products } from '@/lib/database'
import { cn } from '@/lib/utils'

const TRY = [
  {
    icon: Tag,
    title: 'Change a price',
    text: 'Edit a product, save it, and reload this page.',
    href: '/admin/products',
  },
  {
    icon: Image,
    title: 'Add a product',
    text: 'Give it a photo, and put it on a shelf.',
    href: '/admin/products/new',
  },
  {
    icon: Truck,
    title: 'Ship an order',
    text: 'It asks for a tracking number first.',
    href: '/admin/orders?status=paid',
  },
] as const

/** The shop's front. All of it is stored by the build but the shelves, which are read on each visit. */
export default function HomePage() {
  return (
    <>
      <header className="sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6">
          <Link href="/" className="font-heading font-semibold tracking-tight">
            __NAME__
          </Link>
          <Link href="/admin" className={cn(buttonVariants({ variant: 'outline' }))}>
            Open the admin
          </Link>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-16 lg:grid-cols-[5fr_6fr] lg:py-24">
          <div className="flex flex-col items-start gap-6">
            <Badge variant="outline">A sample shop</Badge>
            <h1 className="font-heading text-5xl font-semibold tracking-tighter text-balance sm:text-6xl">
              Good things for the room you work in.
            </h1>
            <p className="max-w-md text-lg text-pretty text-muted-foreground">
              Lamps to read by, desks that stand up, and something to make the coffee with.
            </p>
            <div className="flex flex-wrap gap-3">
              <a href="#shop" className={cn(buttonVariants({ size: 'lg' }), 'px-4')}>
                See the shelves
                <ArrowDown data-icon="inline-end" />
              </a>
              <Link href="/admin" className={cn(buttonVariants({ variant: 'ghost', size: 'lg' }), 'px-4')}>
                Run the shop
                <ArrowRight data-icon="inline-end" />
              </Link>
            </div>
          </div>
          <div aria-hidden className="grid grid-cols-3 gap-3">
            <img
              src="/shop/oak-standing-desk.svg"
              alt=""
              className="col-span-3 aspect-16/10 w-full rounded-2xl object-cover"
            />
            <img src="/shop/arc-floor-lamp.svg" alt="" className="aspect-square w-full rounded-2xl object-cover" />
            <img src="/shop/pour-over-set.svg" alt="" className="aspect-square w-full rounded-2xl object-cover" />
            <img src="/shop/paper-lantern.svg" alt="" className="aspect-square w-full rounded-2xl object-cover" />
          </div>
        </section>

        <div id="shop" className="mx-auto max-w-6xl scroll-mt-14 px-6">
          <Suspense fallback={<LoadingShelves />}>
            <Shelves />
          </Suspense>
        </div>

        <section className="mt-16 border-t bg-muted/40">
          <div className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-16">
            <div className="flex flex-col gap-2">
              <h2 className="font-heading text-3xl font-semibold tracking-tight">Now run it.</h2>
              <p className="max-w-lg text-muted-foreground">
                Everything on these shelves comes from the admin panel. Sign in and try one of these.
              </p>
            </div>
            <ul className="grid gap-4 md:grid-cols-3">
              {TRY.map(({ icon: Icon, title, text, href }) => (
                <li key={title}>
                  <Link href={href} className="group block h-full">
                    <Card className="h-full transition-shadow group-hover:shadow-lg">
                      <CardHeader>
                        <Icon className="mb-6 size-5 text-muted-foreground" />
                        <CardTitle>{title}</CardTitle>
                        <CardDescription>{text}</CardDescription>
                      </CardHeader>
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
    </>
  )
}

/** Each category an admin left visible, with its active products: favourites first. */
async function Shelves() {
  await connection()

  const rows = await db()
    .select({ category: categories, product: products })
    .from(categories)
    .innerJoin(products, eq(products.categoryId, categories.id))
    .where(and(eq(categories.visible, true), eq(products.status, 'active')))
    .orderBy(asc(categories.id), desc(products.featured), asc(products.name))

  if (rows.length === 0) {
    return (
      <p className="border-t py-16 text-muted-foreground">
        The shelves are empty. Publish a product in the admin and it is here.
      </p>
    )
  }

  const shelves = Map.groupBy(rows, ({ category }) => category.id)

  return [...shelves.values()].map((shelf) => {
    const { id, name, description } = shelf[0]!.category

    return (
      <section key={id} aria-labelledby={`shelf-${id}`} className={SHELF}>
        <div className="flex flex-col gap-2 self-start lg:sticky lg:top-24">
          <h2 id={`shelf-${id}`} className="font-heading text-2xl font-semibold tracking-tight">
            {name}
          </h2>
          {description && <p className="text-muted-foreground">{description}</p>}
        </div>
        <ul className={SHELF_ITEMS}>
          {shelf.map(({ product }) => (
            <li key={product.id}>
              <ProductCard product={product} />
            </li>
          ))}
        </ul>
      </section>
    )
  })
}

const SHELF = 'grid gap-8 border-t py-12 lg:grid-cols-[1fr_3fr]'
const SHELF_ITEMS = 'grid gap-4 sm:grid-cols-2 xl:grid-cols-3'

const LoadingShelves = () => (
  <div className={SHELF}>
    <Skeleton className="h-8 w-32" />
    <div className={SHELF_ITEMS}>
      {['one', 'two', 'three'].map((name) => (
        <Skeleton key={name} className="aspect-5/4 w-full rounded-xl" />
      ))}
    </div>
  </div>
)
