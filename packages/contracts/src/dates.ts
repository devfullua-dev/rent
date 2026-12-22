import { z } from 'zod'

const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

export function daysInCalendarMonth(year: number, month: number): number {
  const length = MONTH_LENGTHS[month - 1]
  if (length === undefined) throw new RangeError(`month out of range: ${String(month)}`)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return month === 2 && leap ? 29 : length
}

/** Calendar month, `YYYY-MM`. */
export const monthSchema = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/)
export type Month = z.infer<typeof monthSchema>

function isCalendarDate(value: string): boolean {
  const [year = 0, month = 0, day = 0] = value.split('-').map(Number)
  return day >= 1 && day <= daysInCalendarMonth(year, month)
}

/** Local date, `YYYY-MM-DD`; a date that does not exist is rejected, not rolled over. */
export const localDateSchema = z
  .string()
  .regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])-\d{2}$/, { abort: true })
  .refine(isCalendarDate)
export type LocalDate = z.infer<typeof localDateSchema>
