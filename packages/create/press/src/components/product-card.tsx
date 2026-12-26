import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import type { products } from '@/lib/database'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function ProductCard({ product }: { product: typeof products.$inferSelect }) {
  const soldOut = product.stock === 0

  return (
    <Card className="h-full transition-shadow hover:shadow-lg">
      <div className="relative -mt-(--card-spacing)">
        {product.photo ? (
          <img src={product.photo} alt="" loading="lazy" className="aspect-4/3 w-full object-cover" />
        ) : (
          <div
            aria-hidden
            className="grid aspect-4/3 place-items-center bg-muted font-heading text-6xl text-muted-foreground/50"
          >
            {product.name.charAt(0)}
          </div>
        )}
        {(soldOut || product.featured) && (
          <Badge variant={soldOut ? 'secondary' : 'default'} className="absolute top-3 left-3">
            {soldOut ? 'Sold out' : 'Favourite'}
          </Badge>
        )}
      </div>
      <CardContent className="flex items-baseline justify-between gap-4">
        <h3 className="font-heading text-base font-medium">{product.name}</h3>
        <p className="text-muted-foreground tabular-nums">{money.format(product.price)}</p>
      </CardContent>
    </Card>
  )
}
