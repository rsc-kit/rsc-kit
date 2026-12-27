import { randomBytes } from 'node:crypto'
import { auth } from '../auth'
import { type OrderItem, categories, closeDb, customers, db, orders, products, users } from './index'

// Sample data and the first admin, for a new database:
//
//   __RUN__ db:seed
//
// To start over, delete the file DATABASE_FILE names and run it again. Set
// ADMIN_PASSWORD to choose the admin's password; without it, a new one is shown.

const DAY = 24 * 60 * 60 * 1000
const daysAgo = (days: number) => new Date(Date.now() - days * DAY)

async function seed() {
  if ((await db().$count(users)) > 0) {
    console.log('The database already has users, so nothing was added.')

    return
  }

  const [lighting, desks, kitchen, bags] = await db()
    .insert(categories)
    .values([
      { name: 'Lighting', slug: 'lighting', description: 'Lamps for desks, floors and shelves.' },
      { name: 'Desks', slug: 'desks', description: 'Somewhere to work.' },
      { name: 'Kitchen', slug: 'kitchen', description: 'For cooking, and for coffee.' },
      { name: 'Bags', slug: 'bags', description: 'To carry the rest in.', visible: false },
    ])
    .returning()

  const stock = await db()
    .insert(products)
    .values(
      (
        [
          ['Arc floor lamp', 'LMP-001', lighting, 189, 14, 'active', true],
          ['Clip desk lamp', 'LMP-002', lighting, 49, 3, 'active', false],
          ['Paper lantern', 'LMP-003', lighting, 24.5, 62, 'active', false],
          ['Brass wall light', 'LMP-004', lighting, 119, 0, 'draft', false],
          ['Oak standing desk', 'DSK-001', desks, 749, 6, 'active', true],
          ['Folding side desk', 'DSK-002', desks, 159, 21, 'active', false],
          ['Cable tray', 'DSK-003', desks, 29, 88, 'active', false],
          ['Pour-over set', 'KIT-001', kitchen, 58, 34, 'active', true],
          ['Cast iron pan', 'KIT-002', kitchen, 72, 0, 'active', false],
          ['Linen apron', 'KIT-003', kitchen, 38, 45, 'active', false],
          ['Enamel mug', 'KIT-004', kitchen, 14.5, 120, 'archived', false],
          ['Canvas tote', 'BAG-001', bags, 32, 57, 'active', false],
          ['Waxed backpack', 'BAG-002', bags, 168, 8, 'active', false],
        ] as const
      ).map(([name, sku, category, price, count, status, featured], index) => ({
        name,
        sku,
        price,
        status,
        featured,
        stock: count,
        categoryId: category!.id,
        photo: `/shop/${name.toLowerCase().replaceAll(' ', '-')}.svg`,
        description: featured ? `${name}, one of the shop’s favourites.` : null,
        createdAt: daysAgo(60 - index * 4),
      })),
    )
    .returning()

  const people = await db()
    .insert(customers)
    .values(
      (
        [
          ['Amara Osei', 'Accra'],
          ['Bruno Costa', 'Porto'],
          ['Chloe Martin', 'Lyon'],
          ['Daniel Kim', 'Seoul'],
          ['Elena Petrova', 'Sofia'],
          ['Farid Haddad', 'Beirut'],
          ['Grace Campbell', 'Kingston'],
          ['Hugo Lindqvist', 'Malmö'],
        ] as const
      ).map(([name, city], index) => ({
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

  const email = process.env.ADMIN_EMAIL || 'admin@example.com'
  const password = process.env.ADMIN_PASSWORD || randomBytes(9).toString('base64url')

  // Asked with no request, so there is nobody signed in to be allowed.
  await auth.api.createUser({
    body: { name: 'Admin', email, role: 'admin', password, data: { emailVerified: true } },
  })

  // The scaffolder made the password itself, and says it once it is done.
  if (process.env.ADMIN_PASSWORD) console.log(`Sample data added, and an admin: ${email}`)
  else console.log(`Sample data added. Sign in at /admin as ${email} with the password ${password}`)
}

try {
  await seed()
} finally {
  closeDb()
}
