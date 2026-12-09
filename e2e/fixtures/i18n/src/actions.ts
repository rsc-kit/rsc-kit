'use server'

import { cookies } from '@rsc-kit/core/request'
import { redirect } from '@rsc-kit/core/redirect'
import { createActionClient } from '@rsc-kit/core/action'

/** A Standard Schema, as much of one as these need. */
type Schema<Out> = {
  '~standard': { version: 1; vendor: string; validate: (value: unknown) => { value: Out }; types?: { input: unknown; output: Out } }
}
import { isLocale, locales } from './i18n'

const choice: Schema<{ locale: string; path: string }> = {
  '~standard': {
    version: 1,
    vendor: 'e2e',
    validate: (value) => {
      const { locale, path } = value as Record<string, unknown>

      return { value: { locale: String(locale), path: String(path) } }
    },
  },
}

// Remembered for / next time, then the same page in the language chosen.
// Anyone's to choose: public.
export const chooseLocale = createActionClient().public().input(choice).handler(async ({ input }) => {
  const { locale, path } = input

  if (!isLocale(locale)) return

  ;(await cookies()).set('locale', locale, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })

  const rest = path.replace(new RegExp(`^/(${locales.join('|')})(?=/|$)`), '')

  redirect(`/${locale}${rest.startsWith('/') ? rest : ''}` as never)
})
