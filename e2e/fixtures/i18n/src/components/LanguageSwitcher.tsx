'use client'

import { usePathname } from '@rsc-kit/core/usePathname'
import { chooseLocale } from '../actions'
import type { Locale } from '../i18n'

export function LanguageSwitcher({ label, names }: { label: string; names: Record<Locale, string> }) {
  const path = usePathname()

  return (
    <form action={chooseLocale} aria-label={label}>
      <input type="hidden" name="path" value={path} />
      {Object.entries(names).map(([locale, name]) => (
        <button key={locale} name="locale" value={locale} id={`to-${locale}`}>{name}</button>
      ))}
    </form>
  )
}
