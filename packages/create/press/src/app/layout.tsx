import './styles.css'
import type { ReactNode } from 'react'
import type { Metadata } from '@rsc-kit/core/metadata'

export const metadata: Metadata = {
  title: { template: '%s · __NAME__', default: '__NAME__' },
  icons: '/favicon.svg',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The panel's light or dark choice is a class on <html>, put there before
    // React starts, so React is told the difference is meant.
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-svh bg-background text-foreground antialiased">{children}</body>
    </html>
  )
}
