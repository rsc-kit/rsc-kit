import Link from '@rsc-kit/core/Link'
import type { GenerateMetadata } from '@rsc-kit/core/metadata'
import { alternates, localized, type Locale } from '../../i18n'
import { messages } from '../../messages'
import { Counter } from '../../components/Counter'
import { LanguageSwitcher } from '../../components/LanguageSwitcher'

export const generateMetadata: GenerateMetadata<{ locale: Locale }> = async ({ params }) => {
  const { locale } = await params

  return { title: (await messages(locale)).home.title, alternates: alternates(locale, '') }
}

export default async function Home({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params
  const t = await messages(locale)

  return (
    <main>
      <h1 id="title">{t.home.title}</h1>
      <p id="intro">{t.home.intro}</p>
      <p id="date">{new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(Date.UTC(2026, 0, 15))}</p>
      <p id="price">{new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(1234.5)}</p>
      <Link id="about" href={localized(locale, '/about')}>{t.nav.about}</Link>
      <Counter label={t.counter.label} />
      <LanguageSwitcher label={t.switcher.label} names={{ en: 'English', fr: 'Français' }} />
    </main>
  )
}
