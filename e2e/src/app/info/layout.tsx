import type { ReactNode } from 'react'
import Link from '@rsc-kit/core/Link'
import { InfoHeader } from '../../components/InfoHeader'

export default function InfoLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <InfoHeader />
      <nav>
        {(['/info', '/info/live', '/info/slow', '/info/hole', '/info/team/one', '/info/team/two'] as const).map(
          (href) => (
            <Link key={href} href={href}>
              {href}
            </Link>
          ),
        )}
      </nav>
      {children}
    </>
  )
}
