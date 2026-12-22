import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { BillingRules } from './billing-rules.ts'
import { apartmentCharges, type ApartmentUsage, type Tariffs } from './charges.ts'
import { maintenanceWithMinimum } from './min-area.ts'
import type { Dated } from './rules.ts'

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
const rules: Dated<BillingRules>[] = [
  from('1970-01-01', { minMaintenanceArea: 0, individualHeat: false }),
  from('2027-10-01', { minMaintenanceArea: 3000, individualHeat: true }, 2),
]
const water = { quantity: 1000, estimated: false, trueUps: [] }
const usage = (
  facts: ApartmentUsage['apartment']['facts'],
  owners: ApartmentUsage['apartment']['owners'] = [from('2025-01-01', { accountId: 'u' })],
): ApartmentUsage => ({
  apartment: { id: 'a', number: 1, facts, owners },
  water: { water_cold: water, water_hot: water },
})
const flat = (area: number): ApartmentUsage =>
  usage([from('2025-01-01', { area, residents: 1 })])
const charges = maintenanceWithMinimum(rules)
const maintenance = (month: string, input: ApartmentUsage): [string, number][] =>
  charges(month, input, tariffs)
    .filter((line) => line.service === 'maintenance')
    .map((line) => [line.accountId, line.amount])

describe('minimum maintenance', () => {
  it('bills 25 m² as 30 m² from October 2027', () => {
    expect(maintenance('2027-09', flat(2500))).toEqual([['u', 22_500]])
    expect(maintenance('2027-10', flat(2500))).toEqual([['u', 27_000]])
  })

  it('leaves 30 m² and more as they are', () => {
    expect(maintenance('2027-10', flat(3000))).toEqual([['u', 27_000]])
    expect(maintenance('2027-10', flat(3001))).toEqual([['u', 27_009]])
  })

  it('changes no other line and keeps their order', () => {
    const before = apartmentCharges('2027-10', flat(2500), tariffs)
    const after = charges('2027-10', flat(2500), tariffs)
    expect(after).toEqual([{ ...before[0], amount: 27_000 }, ...before.slice(1)])
  })

  it('applies the minimum to the area and the owner of each day', () => {
    const input = usage(
      [
        from('2025-01-01', { area: 2500, residents: 1 }),
        from('2027-10-21', { area: 4000, residents: 1 }),
      ],
      [from('2025-01-01', { accountId: 'u' }), from('2027-10-11', { accountId: 'v' })],
    )
    // 10 days at 30 m² for u; 10 days at 30 m² and 11 days at 40 m² for v
    expect(maintenance('2027-10', input)).toEqual([
      ['u', 8710],
      ['v', 21_484],
    ])
  })

  it('takes a minimum that starts in the middle of a month from that day', () => {
    const mid = maintenanceWithMinimum([
      from('1970-01-01', { minMaintenanceArea: 0, individualHeat: false }),
      from('2027-09-16', { minMaintenanceArea: 3000, individualHeat: false }),
    ])
    expect(mid('2027-09', flat(2500), tariffs)[0]?.amount).toBe(24_750)
  })

  it('needs a billing rule for every day instead of assuming none', () => {
    expect(() => maintenanceWithMinimum([])('2027-09', flat(2500), tariffs)).toThrow(
      'rule-missing: billing rules on 2027-09-01',
    )
    const late = [from('1970-01-01', { minMaintenanceArea: 0, individualHeat: false }, 3)]
    expect(() => maintenanceWithMinimum(late)('2027-09', flat(2500), tariffs)).toThrow(
      'engine-outdated',
    )
  })

  it('is the stage-one calculation wherever no minimum applies', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9 }),
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 2, max: 28 }),
        (month, area, day) => {
          const name = `2027-0${String(month)}`
          const input = usage(
            [from('2025-01-01', { area, residents: 2 })],
            [
              from('2025-01-01', { accountId: 'u' }),
              from(`${name}-${String(day).padStart(2, '0')}`, { accountId: 'v' }),
            ],
          )
          expect(charges(name, input, tariffs)).toEqual(apartmentCharges(name, input, tariffs))
        },
      ),
    )
  })

  it('never costs less than the minimum and never changes a larger flat', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 10_000 }), (area) => {
        expect(maintenance('2027-11', flat(area))).toEqual([['u', Math.max(area, 3000) * 9]])
      }),
    )
  })
})
