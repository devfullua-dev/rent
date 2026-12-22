import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Tariffs } from './charges.ts'
import {
  calculatePeriodReceipts,
  type Calculators,
  type ClosedReceipt,
  type PeriodInput,
  STAGE_ONE,
} from './period.ts'
import type { Dated } from './rules.ts'
import { stageTwo } from './stage-two.ts'

const from = <T>(validFrom: string, value: T, requiredEngine = 1): Dated<T> => ({
  validFrom,
  requiredEngine,
  value,
})
const tariffs: Tariffs = {
  maintenance: [from('2025-01-01', 900)],
  water_cold: [from('2025-01-01', 3000)],
  water_hot: [from('2025-01-01', 9000)],
  waste: [from('2025-01-01', 3000)],
  heat: [from('2025-01-01', 100_000)],
}
const MONTHS = ['2027-06', '2027-07', '2027-08', '2027-09']

interface Flat {
  area: number
  volumes: number[]
  paid: number
  ownerDay: number
}

const inputOf = (flat: Flat, month: string, closed: ClosedReceipt[]): PeriodInput => {
  const water = {
    baseline: 0,
    months: MONTHS.filter((item) => item <= month).map((item, index) => ({
      month: item,
      volume: flat.volumes[index] ?? 0,
    })),
  }
  return {
    month,
    firstMonth: '2027-06',
    tariffs,
    readingRules: [
      from('2025-01-01', {
        windowFromDay: 20,
        windowToDay: 25,
        anomalyFactor: 3,
        averageMonths: 3,
      }),
    ],
    penaltyRules: [
      from('2025-01-01', { dailyRate: 1000, overdueDay: 21 }),
      from('2027-10-01', { dailyRate: 2000, overdueDay: 21, capPercent: 100 }, 2),
    ],
    seasons: [{ startsOn: '2027-06-01', endsOn: '2027-06-30' }],
    apartments: [
      {
        apartment: {
          id: 'a',
          number: 1,
          facts: [from('2025-01-01', { area: flat.area, residents: 1 })],
          owners: [
            from('2025-01-01', { accountId: 'u' }),
            from(`2027-08-${String(flat.ownerDay).padStart(2, '0')}`, { accountId: 'v' }),
          ],
        },
        houseId: 'h',
        water: { water_cold: water, water_hot: water },
      },
    ],
    heat: new Map([['h/2027-06', 1000]]),
    closed,
    payments: new Map([
      [
        'u',
        [{ id: 'p', date: '2027-08-25', reference: 'r', amount: flat.paid, counted: false }],
      ],
    ]),
  }
}

/** Calculates and closes every month in turn. */
const history = (flat: Flat, calculatorsOf: (month: string) => Calculators) => {
  const closed: ClosedReceipt[] = []
  return MONTHS.map((month) => {
    const { receipts } = calculatePeriodReceipts(
      inputOf(flat, month, [...closed]),
      calculatorsOf(month),
    )
    closed.push(
      ...receipts.map(({ accountId, lines, total }) => ({ month, accountId, lines, total })),
    )
    return receipts
  })
}

const stageTwoOf = (month: string): Calculators =>
  stageTwo({
    billingRules: [
      from('1970-01-01', { minMaintenanceArea: 0, individualHeat: false }),
      from('2027-10-01', { minMaintenanceArea: 3000, individualHeat: true }, 2),
    ],
    readingRules: inputOf({ area: 1, volumes: [], paid: 1, ownerDay: 2 }, month, []).readingRules,
    meters: new Map(),
    houseOf: new Map([['a', 'h']]),
    month,
  }).calculators

describe('stageTwo', () => {
  it('gives what stage one gives for every month before October 2027', async () => {
    await fc.assert(
      fc.property(
        fc.record({
          area: fc.integer({ min: 100, max: 6000 }),
          volumes: fc.array(fc.integer({ min: 0, max: 9000 }), { minLength: 4, maxLength: 4 }),
          paid: fc.integer({ min: 1, max: 200_000 }),
          ownerDay: fc.integer({ min: 2, max: 28 }),
        }),
        (flat) => {
          // readings only grow
          const volumes = flat.volumes.map((_, index) =>
            flat.volumes.slice(0, index + 1).reduce((sum, value) => sum + value, 0),
          )
          const grown = { ...flat, volumes }
          expect(history(grown, stageTwoOf)).toEqual(history(grown, () => STAGE_ONE))
        },
      ),
      { numRuns: 30 },
    )
  })
})
