import { describe, expect, it } from 'vitest'
import {
  dayOfMonth,
  daysOf,
  firstDay,
  lastDay,
  monthsBetween,
  previousMonth,
} from './calendar.ts'

describe('calendar', () => {
  it('steps months over year ends', () => {
    expect(previousMonth('2027-01')).toBe('2026-12')
    expect(previousMonth('2027-11')).toBe('2027-10')
  })

  // Kyiv clocks jump in these months; the calendar must not lose or repeat a day.
  it.each([
    ['2027-03', 31],
    ['2027-10', 31],
    ['2028-02', 29],
  ] as const)('lists every day of %s once', (month, length) => {
    expect(new Set(daysOf(month)).size).toBe(length)
  })

  it('describes a month', () => {
    expect(firstDay('2027-02')).toBe('2027-02-01')
    expect(lastDay('2027-02')).toBe('2027-02-28')
    expect(daysOf('2027-10')).toHaveLength(31)
    expect(daysOf('2027-10')[30]).toBe('2027-10-31')
    expect(dayOfMonth('2027-10-09')).toBe(9)
  })

  it('lists months inclusively', () => {
    expect(monthsBetween('2026-11', '2027-02')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ])
    expect(monthsBetween('2027-02', '2027-02')).toEqual(['2027-02'])
    expect(monthsBetween('2027-03', '2027-02')).toEqual([])
  })
})
