import type { MetadataRoute } from '@rsc-kit/core/metadata'
import { alternates, locales } from '../i18n'

export default function sitemap(): MetadataRoute.Sitemap {
  return ['', '/about'].flatMap((path) =>
    locales.map((locale) => ({ url: `/${locale}${path}`, alternates: { languages: alternates(locale, path).languages } })),
  )
}
