import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  assertNotBelow,
  assertWindowOpen,
  consumptionSeries,
  estimate,
  isAnomalous,
  measuredVolume,
  submissionWindow,
  type ReadingRules,
} from './readings.ts'
import type { Dated } from './rules.ts'

const value: ReadingRules = {
  windowFromDay: 20,
  windowToDay: 25,
  anomalyFactor: 3,
  averageMonths: 3,
}
const rules: Dated<ReadingRules>[] = [{ validFrom: '2025-01-01', requiredEngine: 1, value }]

describe('submission window', () => {
  it.each([
    ['2027-03-19', false],
    ['2027-03-20', true],
    ['2027-03-25', true],
    ['2027-03-26', false],
  ] as const)('on %s is open: %s', (date, open) => {
    expect(submissionWindow(rules, date)).toEqual({
      open,
      month: '2027-03',
      from: '2027-03-20',
      to: '2027-03-25',
    })
  })

  it('refuses a closed window', () => {
    expect(assertWindowOpen(rules, '2027-03-22')).toBe('2027-03')
    expect(() => assertWindowOpen(rules, '2027-03-26')).toThrow(
      'window-closed: 2027-03-20..2027-03-25',
    )
  })
})

describe('meters', () => {
  const meters = [
    { initialValue: 100, finalValue: 700 },
    { initialValue: 5, finalValue: null },
  ]

  it('keeps one sequence over a replacement', () => {
    expect(measuredVolume(meters, 0, 100)).toBe(0)
    expect(measuredVolume(meters, 0, 700)).toBe(600)
    expect(measuredVolume(meters, 1, 5)).toBe(600)
    expect(measuredVolume(meters, 1, 45)).toBe(640)
  })

  it.each([
    [0, 99],
    [0, 701],
    [1, 4],
  ])('refuses on meter %s the value %s', (index, reading) => {
    expect(() => measuredVolume(meters, index, reading)).toThrow('reading-below-previous')
  })

  it.each([
    [2, 10],
    [1, -1],
    [1, 5.5],
  ])('refuses meter %s with value %s as input', (index, reading) => {
    expect(() => measuredVolume(meters, index, reading)).toThrow('invalid-input')
  })

  it('refuses a replaced meter without a final value', () => {
    const broken = [
      { initialValue: 0, finalValue: null },
      { initialValue: 0, finalValue: null },
    ]
    expect(() => measuredVolume(broken, 1, 3)).toThrow('no final value')
  })

  it('compares with the previous reading', () => {
    expect(() => {
      assertNotBelow(5, 5)
    }).not.toThrow()
    expect(() => {
      assertNotBelow(4, 5)
    }).toThrow('reading-below-previous: 4 < 5')
  })
})

describe('anomaly and estimate', () => {
  it.each([
    [300, [100, 100, 100], false],
    [301, [100, 100, 100], true],
    [301, [999, 100, 100, 100], true],
    [31, [10], true],
    [30, [10], false],
    [1, [0, 0, 0], true],
    [0, [0], false],
    [1_000_000, [], false],
  ])('%s after %j is anomalous: %s', (consumption, history, expected) => {
    expect(isAnomalous(consumption, history, value)).toBe(expected)
  })

  it.each([
    [[1, 2, 2], 2],
    [[1, 1, 2], 1],
    [[1, 2], 2],
    [[900, 3, 6, 9], 6],
    [[7], 7],
  ])('estimates %j as %s', (history, expected) => {
    expect(estimate(history, 3)).toBe(expected)
  })

  it('has no estimate without history', () => {
    expect(estimate([], 3)).toBeNull()
  })
})

describe('consumptionSeries', () => {
  it('takes the difference of consecutive readings', () => {
    expect(
      consumptionSeries(
        10,
        [
          { month: '2027-01', volume: 110 },
          { month: '2027-02', volume: 250 },
        ],
        rules,
      ),
    ).toEqual([
      { month: '2027-01', quantity: 100, estimated: false, unknown: false, trueUps: [] },
      { month: '2027-02', quantity: 140, estimated: false, unknown: false, trueUps: [] },
    ])
  })

  it('estimates missing months and settles them with the next reading', () => {
    const series = consumptionSeries(
      0,
      [
        { month: '2027-01', volume: 3000 },
        { month: '2027-02', volume: null },
        { month: '2027-03', volume: null },
        { month: '2027-04', volume: 3000 + 9200 },
        { month: '2027-05', volume: null },
      ],
      rules,
    )
    expect(series[1]).toEqual({ month: '2027-02', quantity: 3000, estimated: true, unknown: false, trueUps: [] })
    // 9200 over 28 + 31 + 30 days
    expect(series[3]).toEqual({
      month: '2027-04',
      quantity: 3101,
      estimated: false,
      unknown: false,
      trueUps: [
        { month: '2027-02', quantity: 2894 - 3000 },
        { month: '2027-03', quantity: 3205 - 3000 },
      ],
    })
    expect(series[4]?.quantity).toBe(Math.round((3000 + 3000 + 3101) / 3))
  })

  it('cannot estimate without history and settles such a month later', () => {
    const series = consumptionSeries(
      0,
      [
        { month: '2027-01', volume: null },
        { month: '2027-02', volume: 5900 },
        { month: '2027-03', volume: null },
      ],
      rules,
    )
    expect(series[0]).toEqual({
      month: '2027-01',
      quantity: 0,
      estimated: true,
      unknown: true,
      trueUps: [],
    })
    expect(series[1]?.trueUps).toEqual([{ month: '2027-01', quantity: 3100 }])
    // the unknown month is not part of the average
    expect(series[2]?.quantity).toBe(2800)
  })

  it('refuses a reading below the previous one', () => {
    expect(() => consumptionSeries(5, [{ month: '2027-01', volume: 4 }], rules)).toThrow(
      'reading-below-previous',
    )
  })

  it('bills exactly what the meter measured once the last month is read', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.option(fc.integer({ min: 0, max: 50_000 })), { maxLength: 10 }),
        fc.integer({ min: 0, max: 50_000 }),
        (steps, last) => {
          let volume = 1000
          const months = [0, ...steps, last].map((step, index) => {
            volume += step ?? 0
            const month = `2027-${String(index + 1).padStart(2, '0')}`
            return { month, volume: step === null ? null : volume }
          })
          const series = consumptionSeries(0, months, rules)
          const billed = series.reduce(
            (sum, item) =>
              sum + item.quantity + item.trueUps.reduce((inner, up) => inner + up.quantity, 0),
            0,
          )
          expect(billed).toBe(volume)
        },
      ),
    )
  })
})
