import type { Metadata } from '../../../../../src/metadata'

// A base read from a variable nobody set - the line a template writes as
// metadataBase: process.env.APP_URL, built where APP_URL is runtime-only. It
// is no base, and must not take away the root layout's.
export const metadata: Metadata = {
  title: 'Share, unset base',
  metadataBase: process.env.RSC_FIXTURE_NEVER_SET,
  openGraph: { url: '/share-unset', images: '/card.png' },
  alternates: { canonical: '/share-unset' },
}

export default function ShareUnsetPage() {
  return <main>share-unset</main>
}
