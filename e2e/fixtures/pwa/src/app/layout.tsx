import type { ReactNode } from 'react'
import Link from '@rsc-kit/core/Link'
import { PageTransition } from '@rsc-kit/core/PageTransition'
import { Status } from '../components/Status'

declare const __RELEASE__: string

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav>
          <Link href="/">Home</Link> <Link href="/about">About</Link>{' '}
          <Link href="/now" prefetch={false}>
            Now
          </Link>{' '}
          <Link href="/never" prefetch={false}>
            Never
          </Link>
        </nav>
        <p id="release">{__RELEASE__}</p>
        <Status />
        <PageTransition webkit="run">{children}</PageTransition>
      </body>
    </html>
  )
}
