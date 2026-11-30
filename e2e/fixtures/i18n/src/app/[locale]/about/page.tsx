import Link from '@rsc-kit/core/Link'
import type { GenerateMetadata } from '@rsc-kit/core/metadata'
import { alternates, localized, type Locale } from '../../../i18n'
import { messages } from '../../../messages'
import { LanguageSwitcher } from '../../../components/LanguageSwitcher'

export const generateMetadata: GenerateMetadata<{ locale: Locale }> = async ({ params }) => {
  const { locale } = await params

  return { title: (await messages(locale)).about.title, alternates: alternates(locale, '/about') }
}

export default async function About({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params
  const t = await messages(locale)

  return (
    <main>
      <h1 id="title">{t.about.title}</h1>
      <Link id="home" href={localized(locale, '')}>{t.nav.home}</Link>
      <LanguageSwitcher label={t.switcher.label} names={{ en: 'English', fr: 'Français' }} />
    </main>
  )
}
