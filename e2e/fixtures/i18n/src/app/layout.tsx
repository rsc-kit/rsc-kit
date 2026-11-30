import type { ReactNode } from 'react'
import type { Metadata } from '@rsc-kit/core/metadata'

// No <html> here: app/[locale]/layout.tsx writes it, with the lang of the
// page. This layout is where the root-level metadata lives.
export const metadata: Metadata = { metadataBase: new URL('https://example.com') }

export default function RootLayout({ children }: { children: ReactNode }) {
  return children
}
