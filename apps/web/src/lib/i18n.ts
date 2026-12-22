import { localeSchema, type Locale } from '@kvartplata/contracts'
import en from '../../messages/en.json'
import uk from '../../messages/uk.json'

export type MessageKey = keyof typeof uk
export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string

const DICTIONARIES: Record<Locale, Record<string, string>> = { uk, en }

export const DEFAULT_LOCALE: Locale = 'uk'
export const LOCALE_COOKIE = 'kv_locale'

export function toLocale(value: unknown): Locale {
  const parsed = localeSchema.safeParse(value)
  return parsed.success ? parsed.data : DEFAULT_LOCALE
}

export function isMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(uk, key)
}

/** `{name}` in a message is replaced with the value of that name. */
export function translator(locale: Locale): Translate {
  const dictionary = DICTIONARIES[locale]
  return (key, values = {}) =>
    (dictionary[key] ?? key).replaceAll(/\{(\w+)\}/g, (whole, name: string) =>
      Object.hasOwn(values, name) ? String(values[name]) : whole,
    )
}

/** For a code that comes from the API: an unknown one is shown with the general message. */
export function translateCode(t: Translate, prefix: string, code: string): string {
  const key = `${prefix}.${code}`
  return isMessageKey(key) ? t(key) : t('error.unknown', { code })
}
