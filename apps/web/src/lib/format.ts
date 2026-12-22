import type { Locale } from '@kvartplata/contracts'
import { scaledText } from './numbers.ts'

const TAG: Record<Locale, string> = { uk: 'uk-UA', en: 'en-GB' }

export interface Format {
  money: (kopiykas: number) => string
  /** Thousandths of m³ or Gcal. */
  volume: (thousandths: number) => string
  /** Hundredths of m². */
  area: (hundredths: number) => string
  /** A local date `YYYY-MM-DD`, shown as the same day. */
  date: (date: string) => string
  /** A month `YYYY-MM`. */
  month: (month: string) => string
  /** A moment, in Kyiv time. */
  instant: (iso: string) => string
}

export function formatter(locale: Locale): Format {
  const tag = TAG[locale]
  const money = new Intl.NumberFormat(tag, { style: 'currency', currency: 'UAH' })
  const decimal = (digits: number) =>
    new Intl.NumberFormat(tag, { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const volume = decimal(3)
  const area = decimal(2)
  // A local date is formatted in UTC from its own midnight, so no zone can move it.
  const date = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeZone: 'UTC' })
  const month = new Intl.DateTimeFormat(tag, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const instant = new Intl.DateTimeFormat(tag, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Kyiv',
  })
  return {
    money: (value) => money.format(scaledText(value, 2)),
    volume: (value) => volume.format(scaledText(value, 3)),
    area: (value) => area.format(scaledText(value, 2)),
    date: (value) => date.format(Date.parse(`${value}T00:00:00Z`)),
    month: (value) => month.format(Date.parse(`${value}-01T00:00:00Z`)),
    instant: (value) => instant.format(Date.parse(value)),
  }
}
