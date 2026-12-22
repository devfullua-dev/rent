import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { daysOf } from './calendar.ts'
import {
  apartmentCharges,
  factsOn,
  ownerOn,
  splitByOwner,
  type Apartment,
  type ApartmentUsage,
  type ChargeLine,
  type Tariffs,
  type WaterUsage,
} from './charges.ts'
import { daysInMonth } from './kyiv-time.ts'
import type { Dated } from './rules.ts'

const from = <T>(validFrom: string, value: T): Dated<T> => ({
  validFrom,
  requiredEngine: 1,
  value,
})
const flat = (maintenance: number, water = 0, waste = 0): Tariffs => ({
  maintenance: [from('2025-01-01', maintenance)],
  water_cold: [from('2025-01-01', water)],
  water_hot: [from('2025-01-01', water * 3)],
  waste: [from('2025-01-01', waste)],
  heat: [],
})
const apartment: Apartment = {
  id: 'a',
  number: 7,
  facts: [from('2025-01-01', { area: 5000, residents: 2 })],
  owners: [from('2025-01-01', { accountId: 'first' })],
}
const idle: WaterUsage = { quantity: 0, estimated: false, trueUps: [] }
const usage = (cold: WaterUsage = idle, target = apartment): ApartmentUsage => ({
  apartment: target,
  water: { water_cold: cold, water_hot: idle },
})
const amounts = (lines: ChargeLine[], service: string) =>
  lines.filter((line) => line.service === service).map((line) => [line.accountId, line.amount])

describe('apartmentCharges', () => {
  it('multiplies each tariff by its base', () => {
    const lines = apartmentCharges(
      '2027-04',
      usage({ quantity: 2500, estimated: true, trueUps: [] }),
      flat(800, 3000, 4500),
    )
    expect(lines).toEqual(
      [
        ['maintenance', 40_000, false],
        ['water_cold', 7500, true],
        ['water_hot', 0, false],
        ['waste', 9000, false],
      ].map(([service, amount, estimated]) => ({
        apartmentId: 'a',
        accountId: 'first',
        service,
        kind: 'service',
        sourceMonth: '2027-04',
        amount,
        estimated,
      })),
    )
  })

  it('splits the month by days when a tariff changes', () => {
    const tariffs = { ...flat(0), maintenance: [from('2025-01-01', 900), from('2027-04-11', 1200)] }
    // 50 m² for 10 days at 9.00 and 20 days at 12.00
    expect(amounts(apartmentCharges('2027-04', usage(), tariffs), 'maintenance')).toEqual([
      ['first', (900 * 50 * 10 + 1200 * 50 * 20) / 30],
    ])
  })

  it('splits water by days, not by owner or meter', () => {
    const tariffs = { ...flat(0), water_cold: [from('2025-01-01', 3000), from('2027-04-16', 4000)] }
    const lines = apartmentCharges(
      '2027-04',
      usage({ quantity: 1000, estimated: false, trueUps: [] }),
      tariffs,
    )
    expect(amounts(lines, 'water_cold')).toEqual([['first', 3500]])
  })

  const changed: Apartment = {
    ...apartment,
    owners: [from('2025-01-01', { accountId: 'first' }), from('2027-04-17', { accountId: 'next' })],
  }

  it('splits between accounts by the price of their days', () => {
    const tariffs = { ...flat(0), maintenance: [from('2025-01-01', 900), from('2027-04-10', 1200)] }
    // 9 days at 9.00 and 7 at 12.00 for the first owner, 14 days at 12.00 for the next one
    const exactFirst = (900 * 50 * 9 + 1200 * 50 * 7) / 30
    const exactNext = (1200 * 50 * 14) / 30
    expect(amounts(apartmentCharges('2027-04', usage(idle, changed), tariffs), 'maintenance')).toEqual(
      [
        ['first', exactFirst],
        ['next', exactNext],
      ],
    )
  })

  it('rounds the apartment once and shares the rounding', () => {
    const lines = apartmentCharges('2027-04', usage(idle, changed), flat(0, 0, 100))
    // 2 residents at 1.00: 16 days and 14 days of 30
    expect(amounts(lines, 'waste')).toEqual([
      ['first', 107],
      ['next', 93],
    ])
  })

  it('prices a true-up by its own month and owners and lets it be negative', () => {
    const tariffs = { ...flat(0), water_cold: [from('2025-01-01', 3000), from('2027-05-01', 9000)] }
    const lines = apartmentCharges(
      '2027-05',
      usage(
        { quantity: 100, estimated: false, trueUps: [{ month: '2027-04', quantity: -200 }] },
        changed,
      ),
      tariffs,
    )
    expect(lines.filter((line) => line.kind === 'true-up')).toEqual(
      [
        ['first', -320],
        ['next', -280],
      ].map(([accountId, amount]) => ({
        apartmentId: 'a',
        accountId,
        service: 'water_cold',
        kind: 'true-up',
        sourceMonth: '2027-04',
        amount,
        estimated: false,
      })),
    )
    expect(amounts(lines.filter((line) => line.kind === 'service'), 'water_cold')).toEqual([
      ['next', 900],
    ])
  })

  it('refuses a true-up of the month itself', () => {
    const water = { quantity: 1, estimated: false, trueUps: [{ month: '2027-05', quantity: 1 }] }
    expect(() => apartmentCharges('2027-05', usage(water), flat(1))).toThrow('true-up')
  })

  it('names what is missing', () => {
    expect(() => factsOn(apartment, '2024-12-31')).toThrow('facts of apartment 7')
    expect(() => ownerOn(apartment, '2024-12-31')).toThrow('owner of apartment 7')
    expect(() => apartmentCharges('2027-04', usage(), { ...flat(1), waste: [] })).toThrow(
      'tariff waste',
    )
  })

  it('splits by the size of negative weights', () => {
    const days = [
      { date: '2027-04-16', weight: -1n },
      { date: '2027-04-17', weight: -3n },
    ]
    expect([...splitByOwner(changed, -8, days)]).toEqual([
      ['first', -2],
      ['next', -6],
    ])
  })

  it('loses no kopiyka when tariffs and owners divide a month', async () => {
    const day = fc.integer({ min: 2, max: 28 })
    await fc.assert(
      fc.property(
        fc.constantFrom('2027-02', '2027-03', '2027-04', '2027-10'),
        day,
        day,
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1000, max: 20_000 }),
        (month, tariffDay, ownerDay, before, after, area) => {
          const date = (value: number) => `${month}-${String(value).padStart(2, '0')}`
          const target: Apartment = {
            ...apartment,
            facts: [from('2025-01-01', { area, residents: 1 })],
            owners: [from('2025-01-01', { accountId: 'x' }), from(date(ownerDay), { accountId: 'y' })],
          }
          const tariffs = {
            ...flat(0),
            maintenance: [from('2025-01-01', before), from(date(tariffDay), after)],
          }
          const lines = apartmentCharges(month, usage(idle, target), tariffs)
          const total = lines
            .filter((line) => line.service === 'maintenance')
            .reduce((sum, line) => sum + line.amount, 0)
          const numerator = daysOf(month).reduce(
            (sum, current) => sum + (current < date(tariffDay) ? before : after) * area,
            0,
          )
          expect(total).toBe(Math.round(numerator / (100 * daysInMonth(month))))
        },
      ),
    )
  })
})
