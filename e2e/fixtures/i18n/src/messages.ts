import type { Locale } from './i18n'

// One import per language, so a page loads only its own. Server-only: a
// client component is handed the strings it shows as props.
const catalogs = {
  en: () => import('./messages/en.json'),
  fr: () => import('./messages/fr.json'),
}

export type Messages = typeof import('./messages/en.json')

export async function messages(locale: Locale): Promise<Messages> {
  return (await catalogs[locale]()).default
}
