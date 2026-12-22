'use client'

import type { Locale } from '@kvartplata/contracts'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { DEFAULT_LOCALE, translator, type Translate } from '../lib/i18n.ts'

const LocaleContext = createContext<Locale>(DEFAULT_LOCALE)

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>
}

export function useT(): Translate {
  const locale = useContext(LocaleContext)
  return useMemo(() => translator(locale), [locale])
}
