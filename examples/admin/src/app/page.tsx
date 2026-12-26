import Link from '@rsc-kit/core/Link'
import type { Metadata } from '@rsc-kit/core/metadata'
import { buttonVariants } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Home' }

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-svh max-w-xl flex-col justify-center gap-4 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">@rsc-kit/press</h1>
      <p className="text-muted-foreground">
        A panel over three data sources: a per-team catalogue paged on the server, categories paged in the browser, and
        customers from a REST API.
      </p>
      <div className="flex gap-2">
        <Link href="/admin" className={buttonVariants()}>
          Open the panel
        </Link>
        <Link href="/contact" className={buttonVariants({ variant: 'outline' })}>
          A public form
        </Link>
        <Link href="/launch" className={buttonVariants({ variant: 'outline' })}>
          A page from blocks
        </Link>
      </div>
    </main>
  )
}
