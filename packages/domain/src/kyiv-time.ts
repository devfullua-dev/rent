import { TZDate } from '@date-fns/tz'
import { daysInCalendarMonth, localDateSchema, monthSchema } from '@kvartplata/contracts'
import type { LocalDate, Month } from '@kvartplata/contracts'

/** The only place that converts between instants and Kyiv wall-clock time. */
export const KYIV_ZONE = 'Europe/Kyiv'

const pad = (value: number): string => String(value).padStart(2, '0')

export function kyivDate(instant: Date): LocalDate {
  const local = new TZDate(instant.getTime(), KYIV_ZONE)
  return localDateSchema.parse(
    `${String(local.getFullYear())}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`,
  )
}

export function monthOf(date: LocalDate): Month {
  return monthSchema.parse(date.slice(0, 7))
}

export function daysInMonth(month: Month): number {
  const [year = 0, index = 0] = monthSchema.parse(month).split('-').map(Number)
  return daysInCalendarMonth(year, index)
}

export function dateInMonth(month: Month, day: number): LocalDate {
  return localDateSchema.parse(`${month}-${pad(day)}`)
}

export function nextMonth(month: Month): Month {
  const [year = 0, index = 0] = monthSchema.parse(month).split('-').map(Number)
  return index === 12 ? `${String(year + 1)}-01` : `${String(year)}-${pad(index + 1)}`
}

/** The instant at which Kyiv clocks show `hour`:00 on `date`. */
export function kyivInstant(date: LocalDate, hour: number): Date {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new RangeError(`hour out of range: ${String(hour)}`)
  }
  const [year = 0, month = 0, day = 0] = localDateSchema.parse(date).split('-').map(Number)
  return new TZDate(year, month - 1, day, hour, 0, 0, 0, KYIV_ZONE)
}
