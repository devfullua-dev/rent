import { parseISO } from 'date-fns'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  dateInMonth,
  daysInMonth,
  kyivDate,
  kyivInstant,
  monthOf,
  nextMonth,
} from './kyiv-time.ts'

describe('kyivDate', () => {
  it.each([
    // winter, UTC+2
    ['2027-01-31T21:59:59.999Z', '2027-01-31'],
    ['2027-01-31T22:00:00.000Z', '2027-02-01'],
    // summer, UTC+3
    ['2027-06-30T20:59:59.999Z', '2027-06-30'],
    ['2027-06-30T21:00:00.000Z', '2027-07-01'],
  ])('maps %s to %s', (instant, date) => {
    expect(kyivDate(parseISO(instant))).toBe(date)
  })
})

describe('kyivInstant', () => {
  it.each([
    ['2027-03-20', '2027-03-20T07:00:00.000Z'],
    ['2027-04-20', '2027-04-20T06:00:00.000Z'],
    // the days on which daylight saving time starts and ends
    ['2027-03-28', '2027-03-28T06:00:00.000Z'],
    ['2027-10-31', '2027-10-31T07:00:00.000Z'],
  ] as const)('puts 09:00 of %s at %s', (date, instant) => {
    expect(kyivInstant(date, 9).getTime()).toBe(parseISO(instant).getTime())
  })

  it.each([-1, 24, 1.5])('rejects hour %s', (hour) => {
    expect(() => kyivInstant('2027-03-20', hour)).toThrow(RangeError)
  })

  it('accepts the first and the last hour of a day', () => {
    expect(kyivDate(kyivInstant('2027-03-20', 0))).toBe('2027-03-20')
    expect(kyivDate(kyivInstant('2027-03-20', 23))).toBe('2027-03-20')
  })
})

describe('month arithmetic', () => {
  it('steps over the year end', () => {
    expect(nextMonth('2026-12')).toBe('2027-01')
    expect(nextMonth('2027-09')).toBe('2027-10')
    expect(monthOf('2027-10-01')).toBe('2027-10')
    expect(daysInMonth('2028-02')).toBe(29)
  })

  it('keeps every day of every month inside that month', async () => {
    const month = fc
      .tuple(fc.integer({ min: 2025, max: 2035 }), fc.integer({ min: 1, max: 12 }))
      .map(([year, index]) => `${String(year)}-${String(index).padStart(2, '0')}`)
    await fc.assert(
      fc.property(month, fc.nat(), fc.integer({ min: 0, max: 23 }), (value, seed, hour) => {
        const day = (seed % daysInMonth(value)) + 1
        const date = dateInMonth(value, day)
        expect(monthOf(kyivDate(kyivInstant(date, hour)))).toBe(value)
      }),
    )
  })

  it('refuses a day the month does not have', () => {
    expect(() => dateInMonth('2027-02', 29)).toThrow()
  })
})
