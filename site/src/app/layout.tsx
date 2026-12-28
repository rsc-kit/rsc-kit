import type { ReactNode } from 'react'
import type { Metadata } from '@rsc-kit/core/metadata'
import './styles.css'

// The two faces are declared in styles.css; both are preloaded.
import mona from '@fontsource-variable/mona-sans/files/mona-sans-latin-wdth-normal.woff2?url'
import commit from '@fontsource/commit-mono/files/commit-mono-latin-400-normal.woff2?url'

export const metadata: Metadata = {
  metadataBase: 'https://rsc-kit.dev',
  title: 'rsc-kit',
  description:
    'A React framework for building with AI agents. Start from a working admin, site, database and sign-in, and a build that catches mistakes.',
  openGraph: {
    title: 'rsc-kit',
    description: 'The React framework built for AI agents, with an admin panel ready to use.',
    type: 'website',
  },
  twitter: { card: 'summary_large_image' },
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta name="color-scheme" content="dark" />
        <meta name="theme-color" content="#120d07" />
        {[mona, commit].map((href) => (
          <link key={href} rel="preload" href={href} as="font" type="font/woff2" crossOrigin="anonymous" />
        ))}
      </head>
      <body>{children}</body>
    </html>
  )
}
