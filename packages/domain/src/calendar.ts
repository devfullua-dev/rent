import { localDateSchema, monthSchema } from '@kvartplata/contracts'
import type { LocalDate, Month } from '@kvartplata/contracts'
import { dateInMonth, daysInMonth, nextMonth } from './kyiv-time.ts'

/** Arithmetic on calendar dates; instants and zones live in kyiv-time. */
export function previousMonth(month: Month): Month {
  const [year = 0, index = 0] = monthSchema.parse(month).split('-').map(Number)
  return index === 1
    ? `${String(year - 1)}-12`
    : `${String(year)}-${String(index - 1).padStart(2, '0')}`
}

export function firstDay(month: Month): LocalDate {
  return dateInMonth(month, 1)
}

export function lastDay(month: Month): LocalDate {
  return dateInMonth(month, daysInMonth(month))
}

export function daysOf(month: Month): LocalDate[] {
  return Array.from({ length: daysInMonth(month) }, (_, index) => dateInMonth(month, index + 1))
}

export function dayOfMonth(date: LocalDate): number {
  return Number(localDateSchema.parse(date).slice(8))
}

/** `from`..`to` inclusive; empty when `from` is after `to`. */
export function monthsBetween(from: Month, to: Month): Month[] {
  const months: Month[] = []
  const count = monthIndex(to) - monthIndex(from) + 1
  let month = from
  for (let step = 0; step < count; step += 1) {
    months.push(month)
    month = nextMonth(month)
  }
  return months
}

function monthIndex(month: Month): number {
  const [year = 0, index = 0] = monthSchema.parse(month).split('-').map(Number)
  return year * 12 + index
}
