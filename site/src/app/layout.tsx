import type { ReactNode } from 'react'
import type { Metadata } from '@rsc-kit/core/metadata'
import './styles.css'

// Two faces, latin only, declared here rather than through Fontsource's
// stylesheets, which declare every script of every family. Both are preloaded
// and `swap`: with `optional`, a first visit was set in Helvetica and Courier.
import mona from '@fontsource-variable/mona-sans/files/mona-sans-latin-wdth-normal.woff2?url'
import commit from '@fontsource/commit-mono/files/commit-mono-latin-400-normal.woff2?url'

const LATIN =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'

const FACES = `
@font-face { font-family: 'Mona Sans'; font-style: normal; font-weight: 200 900; font-stretch: 75% 125%; font-display: swap; src: url(${mona}) format('woff2'); unicode-range: ${LATIN}; }
@font-face { font-family: 'Commit Mono'; font-style: normal; font-weight: 400; font-display: swap; src: url(${commit}) format('woff2'); unicode-range: ${LATIN}; }
`

export const metadata: Metadata = {
  metadataBase: 'https://rsc-kit.dev',
  title: 'rsc-kit',
  description:
    'React Server Components on Vite. Pages arrive as HTML, and only the components you mark run in the browser.',
  openGraph: {
    title: 'rsc-kit',
    description: 'JavaScript only where you turn it on. React Server Components on Vite.',
    type: 'website',
  },
  twitter: { card: 'summary_large_image' },
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta name="color-scheme" content="light" />
        <meta name="theme-color" content="#1c4a50" />
        {[mona, commit].map((href) => (
          <link key={href} rel="preload" href={href} as="font" type="font/woff2" crossOrigin="anonymous" />
        ))}
        <style>{FACES}</style>
      </head>
      <body>{children}</body>
    </html>
  )
}
