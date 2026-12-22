import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Apartment, Tariffs } from './charges.ts'
import { heatBill, heatCharges, heatingDays, type Season } from './heat.ts'
import type { Dated } from './rules.ts'

const from = <T>(validFrom: string, value: T): Dated<T> => ({
  validFrom,
  requiredEngine: 1,
  value,
})
const seasons: Season[] = [{ startsOn: '2026-10-15', endsOn: '2027-04-10' }]
const tariffs: Tariffs = {
  maintenance: [],
  water_cold: [],
  water_hot: [],
  waste: [],
  heat: [from('2025-01-01', 100_000), from('2027-04-06', 200_000)],
}
const apartment = (number: number, area: number, ownerFrom?: string): Apartment => ({
  id: `a${String(number)}`,
  number,
  facts: [from('2025-01-01', { area, residents: 1 })],
  owners: [
    from('2025-01-01', { accountId: `u${String(number)}` }),
    ...(ownerFrom ? [from(ownerFrom, { accountId: `v${String(number)}` })] : []),
  ],
})

describe('heating season', () => {
  it('includes both ends', () => {
    expect(heatingDays('2026-10', seasons)).toHaveLength(17)
    expect(heatingDays('2027-04', seasons)).toHaveLength(10)
    expect(heatingDays('2027-05', seasons)).toEqual([])
  })

  it('prices the house meter by the season days', () => {
    // 3 Gcal, 5 days at 1000.00 and 5 at 2000.00
    expect(heatBill(3000, heatingDays('2027-04', seasons), tariffs)).toBe(450_000)
    expect(heatBill(3000, [], tariffs)).toBe(0)
  })

  it('charges nothing out of season, read or not', () => {
    const house = { apartments: [apartment(1, 100)], seasons, tariffs }
    expect(heatCharges({ ...house, month: '2027-06', consumption: null })).toEqual([])
    expect(() => heatCharges({ ...house, month: '2027-01', consumption: null })).toThrow(
      'no-history',
    )
  })

  it('shares the bill by area, spare kopiykas to the lower number', () => {
    const lines = heatCharges({
      month: '2027-01',
      apartments: [apartment(3, 100), apartment(1, 100), apartment(2, 100)],
      consumption: 1,
      seasons,
      tariffs,
    })
    expect(lines.map((line) => [line.apartmentId, line.accountId, line.amount])).toEqual([
      ['a1', 'u1', 34],
      ['a2', 'u2', 33],
      ['a3', 'u3', 33],
    ])
    expect(lines[0]).toMatchObject({
      service: 'heat',
      kind: 'service',
      sourceMonth: '2027-01',
      estimated: false,
    })
  })

  it('splits a share between owners by the price of the season days', () => {
    const lines = heatCharges({
      month: '2027-04',
      apartments: [apartment(1, 100, '2027-04-06')],
      consumption: 3000,
      seasons,
      tariffs,
    })
    expect(lines.map((line) => [line.accountId, line.amount])).toEqual([
      ['u1', 150_000],
      ['v1', 300_000],
    ])
  })

  it('adds up to the house bill for any areas', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 50_000 }), { minLength: 1, maxLength: 40 }),
        fc.integer({ min: 0, max: 500_000 }),
        fc.constantFrom('2026-10', '2027-01', '2027-04'),
        (areas, consumption, month) => {
          const lines = heatCharges({
            month,
            apartments: areas.map((area, index) => apartment(index + 1, area, `${month}-09`)),
            consumption,
            seasons,
            tariffs,
          })
          expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(
            heatBill(consumption, heatingDays(month, seasons), tariffs),
          )
        },
      ),
    )
  })
})
