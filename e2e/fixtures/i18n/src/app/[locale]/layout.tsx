import type { ReactNode } from 'react'
import { notFound } from '@rsc-kit/core/not-found'
import { isLocale, locales } from '../../i18n'

// Every locale, listed once: every page beneath is stored in each.
export function generateStaticParams() {
  return locales.map((locale) => ({ locale }))
}

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params

  if (!isLocale(locale)) notFound()

  return (
    <html lang={locale}>
      <body>{children}</body>
    </html>
  )
}
