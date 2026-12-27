import { categories, customers, db, type OrderItem, orders, products } from './index'

// A team's sample records. The seed gives each of its teams some, and the
// tests use them to show that neither sees the other's: add a table, and add
// rows of it here.

const DAY = 24 * 60 * 60 * 1000
const daysAgo = (days: number) => new Date(Date.now() - days * DAY)

const SHELVES = {
  workshop: [
    { name: 'Lighting', slug: 'lighting', description: 'Lamps for desks, floors and shelves.' },
    { name: 'Desks', slug: 'desks', description: 'Somewhere to work.' },
  ],
  pantry: [
    { name: 'Kitchen', slug: 'kitchen', description: 'For cooking, and for coffee.' },
    { name: 'Bags', slug: 'bags', description: 'To carry the rest in.', visible: false },
  ],
}

const PRODUCTS = [
  ['Arc floor lamp', 'LMP-001', 'lighting', 189, 14, 'active', true],
  ['Clip desk lamp', 'LMP-002', 'lighting', 49, 3, 'active', false],
  ['Paper lantern', 'LMP-003', 'lighting', 24.5, 62, 'active', false],
  ['Brass wall light', 'LMP-004', 'lighting', 119, 0, 'draft', false],
  ['Oak standing desk', 'DSK-001', 'desks', 749, 6, 'active', true],
  ['Folding side desk', 'DSK-002', 'desks', 159, 21, 'active', false],
  ['Cable tray', 'DSK-003', 'desks', 29, 88, 'active', false],
  ['Pour-over set', 'KIT-001', 'kitchen', 58, 34, 'active', true],
  ['Cast iron pan', 'KIT-002', 'kitchen', 72, 0, 'active', false],
  ['Linen apron', 'KIT-003', 'kitchen', 38, 45, 'active', false],
  ['Enamel mug', 'KIT-004', 'kitchen', 14.5, 120, 'archived', false],
  ['Canvas tote', 'BAG-001', 'bags', 32, 57, 'active', false],
  ['Waxed backpack', 'BAG-002', 'bags', 168, 8, 'active', false],
] as const

const PEOPLE = {
  workshop: [
    ['Amara Osei', 'Accra'],
    ['Bruno Costa', 'Porto'],
    ['Chloe Martin', 'Lyon'],
    ['Daniel Kim', 'Seoul'],
  ],
  pantry: [
    ['Elena Petrova', 'Sofia'],
    ['Farid Haddad', 'Beirut'],
    ['Grace Campbell', 'Kingston'],
    ['Hugo Lindqvist', 'Malmö'],
  ],
} as const

/** Categories, products, customers and orders, for a team that has none. */
export async function addSample(organizationId: string, which: keyof typeof SHELVES): Promise<void> {
  const shelves = await db()
    .insert(categories)
    .values(SHELVES[which].map((shelf) => ({ ...shelf, organizationId })))
    .returning()

  const stock = await db()
    .insert(products)
    .values(
      PRODUCTS.filter(([, , shelf]) => shelves.some(({ slug }) => slug === shelf)).map(
        ([name, sku, shelf, price, count, status, featured], index) => ({
          organizationId,
          name,
          sku,
          price,
          status,
          featured,
          stock: count,
          categoryId: shelves.find(({ slug }) => slug === shelf)!.id,
          photo: `/shop/${name.toLowerCase().replaceAll(' ', '-')}.svg`,
          description: featured ? `${name}, one of the shop’s favourites.` : null,
          createdAt: daysAgo(60 - index * 4),
        }),
      ),
    )
    .returning()

  const people = await db()
    .insert(customers)
    .values(
      PEOPLE[which].map(([name, city], index) => ({
        organizationId,
        name,
        city,
        email: `${name.split(' ')[0]!.toLowerCase()}@example.com`,
        createdAt: daysAgo(90 - index * 9),
      })),
    )
    .returning()

  // The same every time: one or two products each, newer orders further from done.
  const placed = Array.from({ length: 32 }, (_, index) => {
    const items: OrderItem[] = Array.from({ length: 1 + (index % 2) }, (_item, line) => {
      const product = stock[(index * 5 + line * 3) % stock.length]!

      return { productId: product.id, quantity: 1 + ((index + line) % 3), price: product.price }
    })
    const days = (31 - index) * 0.8
    const status = index % 11 === 5 ? 'cancelled' : days > 12 ? 'delivered' : days > 6 ? 'shipped' : 'paid'
    const sent = status === 'delivered' || status === 'shipped'

    return {
      organizationId,
      number: `#${1001 + index}`,
      customerId: people[(index * 3) % people.length]!.id,
      status: index > 28 ? ('pending' as const) : (status as 'cancelled' | 'delivered' | 'shipped' | 'paid'),
      items,
      total: items.reduce((sum, { price, quantity }) => sum + price * quantity, 0),
      carrier: sent ? 'DHL' : null,
      tracking: sent ? `JD${4_100_200 + index * 37}` : null,
      createdAt: daysAgo(days),
    }
  })

  await db().insert(orders).values(placed)
}
