'use server'

import { cookies } from '@rsc-kit/core/request'
import { redirect } from '@rsc-kit/core/redirect'
import { isLocale, locales } from './i18n'

// Remembered for / next time, then the same page in the language chosen.
export async function chooseLocale(form: FormData): Promise<void> {
  const locale = String(form.get('locale'))
  const path = String(form.get('path'))

  if (!isLocale(locale)) return

  ;(await cookies()).set('locale', locale, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })

  const rest = path.replace(new RegExp(`^/(${locales.join('|')})(?=/|$)`), '')

  redirect(`/${locale}${rest.startsWith('/') ? rest : ''}` as never)
}
