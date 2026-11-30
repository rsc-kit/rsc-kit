export const locales = ['en', 'fr'] as const
export type Locale = (typeof locales)[number]
export const defaultLocale: Locale = 'en'

export function isLocale(value: string | undefined): value is Locale {
  return (locales as readonly (string | undefined)[]).includes(value)
}

/** The guide's negotiate(): the best supported match for an Accept-Language header. */
export function negotiate(header: string | null): Locale {
  const wanted = (header ?? '')
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.trim().toLowerCase().split(';')
      const q = params.find((p) => p.trim().startsWith('q='))

      return { tag: tag.trim(), q: q ? Number(q.trim().slice(2)) : 1 }
    })
    .filter((entry) => entry.tag && entry.q > 0)
    .sort((a, b) => b.q - a.q)

  for (const { tag } of wanted) {
    if (isLocale(tag)) return tag
    if (isLocale(tag.split('-')[0])) return tag.split('-')[0] as Locale
  }

  return defaultLocale
}

/** A path in a locale, typed so a Link still checks it against the routes. */
export function localized<P extends string>(locale: Locale, path: P): `/${Locale}${P}` {
  return `/${locale}${path}`
}

/** The same page in every locale, for metadata's alternates. */
export function alternates(locale: Locale, path: string) {
  return {
    canonical: `/${locale}${path}`,
    languages: {
      ...Object.fromEntries(locales.map((l) => [l, `/${l}${path}`])),
      'x-default': `/${defaultLocale}${path}`,
    },
  }
}
