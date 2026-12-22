import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Apartment, ChargeLine, Tariffs } from './charges.ts'
import { heatCharges, type HouseHeat, type Season } from './heat.ts'
import { individualHeat, type IndividualHeat } from './heat-individual.ts'
import {
  calculatePeriodReceipts,
  heatKey,
  STAGE_ONE,
  type ClosedReceipt,
  type PeriodInput,
} from './period.ts'
import type { Dated } from './rules.ts'

const from = <T>(validFrom: string, value: T): Dated<T> => ({
  validFrom,
  requiredEngine: 1,
  value,
})
const seasons: Season[] = [{ startsOn: '2027-10-01', endsOn: '2028-04-10' }]
const tariffs: Tariffs = {
  maintenance: [from('2025-01-01', 0)],
  water_cold: [from('2025-01-01', 0)],
  water_hot: [from('2025-01-01', 0)],
  waste: [from('2025-01-01', 0)],
  heat: [from('2025-01-01', 100_000)],
}
const billingRules = [
  from('1970-01-01', { minMaintenanceArea: 0, individualHeat: false }),
  from('2027-10-01', { minMaintenanceArea: 3000, individualHeat: true }),
]
const readingRules = [
  from('2025-01-01', { windowFromDay: 20, windowToDay: 25, anomalyFactor: 3, averageMonths: 3 }),
]
const apartment = (number: number, area: number): Apartment => ({
  id: `a${String(number)}`,
  number,
  facts: [from('2025-01-01', { area, residents: 1 })],
  owners: [from('2025-01-01', { accountId: `u${String(number)}` })],
})
const flats = [apartment(1, 5000), apartment(2, 3000), apartment(3, 2000)]

/** Apartment 1 has a meter from October 2027; `volumes` are its readings month by month. */
const data = (month: string, volumes: (number | null)[]): IndividualHeat => ({
  billingRules,
  readingRules,
  meters: new Map([
    [
      'a1',
      {
        meteredFrom: '2027-10',
        history: {
          baseline: 0,
          months: volumes.map((volume, index) => ({
            month: ['2027-10', '2027-11', '2027-12'][index] ?? '',
            volume,
          })),
        },
      },
    ],
  ]),
  houseOf: new Map(flats.map((flat) => [flat.id, 'h'])),
  month,
})

const house = (month: string, consumption: number): HouseHeat => ({
  month,
  apartments: flats,
  consumption,
  seasons,
  tariffs,
})
const total = (lines: readonly ChargeLine[]) => lines.reduce((sum, line) => sum + line.amount, 0)
const of = (lines: readonly ChargeLine[], id: string) =>
  total(lines.filter((line) => line.apartmentId === id))

describe('individual heat meters', () => {
  it('bills the meter to its apartment and the rest to the others by area', () => {
    const calculation = individualHeat(data('2027-10', [400]))
    const lines = calculation.heat(house('2027-10', 1000))
    expect(flats.map((flat) => of(lines, flat.id))).toEqual([40_000, 36_000, 24_000])
    expect(calculation.shortfalls()).toEqual([])
  })

  it('shares nothing when the meters exceed the house and reports it', () => {
    const calculation = individualHeat(data('2027-10', [1500]))
    const lines = calculation.heat(house('2027-10', 1000))
    expect(flats.map((flat) => of(lines, flat.id))).toEqual([150_000, 0, 0])
    expect(calculation.shortfalls()).toEqual([{ houseId: 'h', month: '2027-10', amount: -50_000 }])
  })

  it('refuses a calculated month with nothing to estimate from', () => {
    const calculation = individualHeat(data('2027-10', [null]))
    expect(() => calculation.heat(house('2027-10', 1000))).toThrow('no-history')
  })

  it('collects any house bill to the kopiyka', async () => {
    const volume = fc.integer({ min: 0, max: 5_000_000 })
    await fc.assert(
      fc.property(volume, volume, (consumption, own) => {
        const calculation = individualHeat(data('2027-10', [own]))
        const collected = total(calculation.heat(house('2027-10', consumption)))
        const [short] = calculation.shortfalls()
        expect(collected + (short?.amount ?? 0)).toBe(consumption * 100)
      }),
    )
  })

  it('is stage one to the kopiyka before the rules and without meters', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.constantFrom('2027-01', '2027-10', '2028-02'),
        (consumption, month) => {
          const early = { ...house(month, consumption), seasons: [...seasons, wholeYear] }
          const unmetered = { ...data(month, []), meters: new Map() }
          expect(individualHeat(unmetered).heat(early)).toEqual(heatCharges(early))
          const old = { ...early, month: '2027-09' }
          expect(individualHeat(data('2027-09', [])).heat(old)).toEqual(heatCharges(old))
        },
      ),
    )
  })

  it('collects every month once across closed periods with an estimate and a true-up', () => {
    const months = ['2027-10', '2027-11', '2027-12']
    const volumes = [300, null, 700]
    const closed: ClosedReceipt[] = []
    for (const [index, month] of months.entries()) {
      const empty = {
        baseline: 0,
        months: months.slice(0, index + 1).map((item) => ({ month: item, volume: 0 })),
      }
      const input: PeriodInput = {
        month,
        firstMonth: '2027-10',
        tariffs,
        readingRules,
        penaltyRules: [from('2025-01-01', { dailyRate: 0, overdueDay: 21 })],
        seasons,
        apartments: flats.map((flat) => ({
          apartment: flat,
          houseId: 'h',
          water: { water_cold: empty, water_hot: empty },
        })),
        heat: new Map(months.map((item) => [heatKey('h', item), 1000])),
        closed,
        payments: new Map(),
      }
      const { heat } = individualHeat(data(month, volumes.slice(0, index + 1)))
      const { receipts } = calculatePeriodReceipts(input, { ...STAGE_ONE, heat })
      closed.push(...receipts.map((receipt) => ({ month, ...receipt })))
    }
    const billed = new Map<string, number>()
    for (const receipt of closed) {
      for (const line of receipt.lines) {
        if (line.type === 'penalty') continue
        const subject = line.type === 'charge' ? line.service : line.subject
        if (!subject.startsWith('heat')) continue
        const source =
          line.type === 'charge'
            ? line.sourceMonth
            : (subject.split(':')[1] ?? line.month)
        billed.set(source, (billed.get(source) ?? 0) + line.amount)
      }
    }
    expect(months.map((month) => billed.get(month))).toEqual([100_000, 100_000, 100_000])
  })
})

const wholeYear: Season = { startsOn: '2027-01-01', endsOn: '2027-09-30' }
