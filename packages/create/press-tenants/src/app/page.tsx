import { ArrowRight, Boxes, ShieldCheck, UserPlus } from 'lucide-react'
import Link from '@rsc-kit/core/Link'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

const TRY = [
  {
    icon: Boxes,
    title: 'Switch team',
    text: 'The sample has two. The products, the orders and the dashboard are each team’s own.',
    href: '/admin',
  },
  {
    icon: UserPlus,
    title: 'Invite someone',
    text: 'Give them a role and send the link. It works for their email only.',
    href: '/admin/team',
  },
  {
    icon: ShieldCheck,
    title: 'Start a team',
    text: 'It opens empty, and only the people in it ever see what is added.',
    href: '/teams/new',
  },
] as const

/** The front page. Stored by the build: nothing on it depends on who is looking. */
export default function HomePage() {
  return (
    <>
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6">
          <Link href="/" className="font-heading font-semibold tracking-tight">
            __NAME__
          </Link>
          <Link href="/admin" className={cn(buttonVariants({ variant: 'outline' }))}>
            Sign in
          </Link>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-16 px-6 py-16 lg:py-24">
        <section className="flex flex-col items-start gap-6">
          <Badge variant="outline">A sample shop for every team</Badge>
          <h1 className="max-w-3xl font-heading text-5xl font-semibold tracking-tighter text-balance sm:text-6xl">
            One app. Each team sees its own.
          </h1>
          <p className="max-w-lg text-lg text-pretty text-muted-foreground">
            Make an account, start a team and invite the people you work with.
          </p>
          <Link href="/admin/register" className={cn(buttonVariants({ size: 'lg' }), 'px-4')}>
            Create an account
            <ArrowRight data-icon="inline-end" />
          </Link>
        </section>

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
      </main>
    </>
  )
}
