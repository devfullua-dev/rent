import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { monthsBetween } from './calendar.ts'
import type { LedgerCharge, LedgerPayment } from './ledger.ts'
import { cappedPenalty, type CappedPenaltyRules } from './penalty-cap.ts'
import { chargeOf, penaltyFor } from './penalty.ts'
import type { Dated } from './rules.ts'

const from = (
  validFrom: string,
  dailyRate: number,
  capPercent: number | null = null,
): Dated<CappedPenaltyRules> => ({
  validFrom,
  requiredEngine: 1,
  value: { dailyRate, overdueDay: 21, capPercent },
})
const debt = (period: string, amount: number) =>
  chargeOf(period, 'principal', amount, [from('2025-01-01', 1000)])
const paid = (date: string, amount: number, reference = date): LedgerPayment => ({
  date,
  amount,
  reference,
})
const series = (
  months: readonly string[],
  charges: readonly LedgerCharge[],
  payments: readonly LedgerPayment[],
  rules: readonly Dated<CappedPenaltyRules>[],
): number[] => months.map((month) => cappedPenalty(month, charges, payments, rules))
const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0)

// 10 % a day: a debt overdue from the 21st reaches 100 % on the 30th
const fast = [from('2025-01-01', 100_000, 100)]

describe('cappedPenalty', () => {
  it('stops at the debt, within one month and then for good', () => {
    const charges = [debt('2027-09', 10_000)]
    expect(series(['2027-10', '2027-11', '2027-12'], charges, [], fast)).toEqual([10_000, 0, 0])
  })

  it('stops in a later month at what is left of the room', () => {
    // 1 % a day of 100.00: 11.00 in October, 30.00 and 31.00, then the last 28.00
    const rules = [from('2025-01-01', 10_000, 100)]
    const months = monthsBetween('2027-10', '2028-02')
    expect(series(months, [debt('2027-09', 10_000)], [], rules)).toEqual([
      1100, 3000, 3100, 2800, 0,
    ])
  })

  it('takes the percent of the charged amount, rounded down', () => {
    const rules = [from('2025-01-01', 100_000, 50)]
    const charges = [debt('2027-09', 10_001)]
    expect(series(['2027-10', '2027-11'], charges, [], rules)).toEqual([5000, 0])
    // most of the debt paid: the cap stays at half of what was charged
    const part = [paid('2027-10-22', 9101)]
    expect(series(['2027-10', '2027-11', '2027-12'], charges, part, rules)).toEqual([
      1900, 2700, 400,
    ])
  })

  it('treats a cap of zero as a cap and no cap as none', () => {
    const charges = [debt('2027-09', 10_000)]
    expect(cappedPenalty('2027-11', charges, [], [from('2025-01-01', 1000, 0)])).toBe(0)
    expect(cappedPenalty('2027-11', charges, [], [from('2025-01-01', 1000, null)])).toBe(300)
    const bare = [
      { validFrom: '2025-01-01', requiredEngine: 1, value: { dailyRate: 1000, overdueDay: 21 } },
    ]
    expect(cappedPenalty('2027-11', charges, [], bare)).toBe(300)
  })

  it('keeps every debt within its cap when a month rounds up', () => {
    const rules = [from('2025-01-01', 100_000, 100), from('2027-11-01', 4000, 100)]
    const charges = [debt('2027-08', 3100), debt('2027-09', 100), debt('2027-10', 100)]
    const months = monthsBetween('2027-09', '2030-12')
    expect(total(series(months, charges, [], rules))).toBe(3300)
  })

  it('applies the cap only from the day of its rule and never takes back', () => {
    const charges = [debt('2027-09', 10_000)]
    const over = [from('2025-01-01', 100_000), from('2027-11-01', 100_000, 100)]
    // 110 % accrued before the cap began stays
    expect(series(['2027-10', '2027-11', '2027-12'], charges, [], over)).toEqual([11_000, 0, 0])
    const late = [from('2025-01-01', 100_000), from('2027-10-31', 100_000, 100)]
    expect(cappedPenalty('2027-10', charges, [], late)).toBe(10_000)
    const lifted = [from('2025-01-01', 100_000, 100), from('2027-10-29', 100_000)]
    // 80 % under the cap, then three days without one
    expect(cappedPenalty('2027-10', charges, [], lifted)).toBe(11_000)
  })

  it('counts what was accrued before the cap against it', () => {
    const rules = [from('2025-01-01', 10_000), from('2027-11-01', 10_000, 100)]
    const months = monthsBetween('2027-10', '2028-02')
    expect(series(months, [debt('2027-09', 10_000)], [], rules)).toEqual([
      1100, 3000, 3100, 2800, 0,
    ])
  })

  it('caps one debt while another goes on', () => {
    const charges = [debt('2027-09', 100), debt('2027-10', 100_000)]
    const rules = [from('2025-01-01', 10_000, 100)]
    expect(series(['2027-10', '2027-11', '2028-02'], charges, [], rules)).toEqual([
      11, 10_030, 28_000,
    ])
  })

  it('stops with the payment of the debt', () => {
    const charges = [debt('2027-09', 10_000)]
    const money = [paid('2027-10-23', 10_000)]
    expect(series(['2027-10', '2027-11'], charges, money, fast)).toEqual([2000, 0])
  })

  it('is nothing without an overdue debt and needs no rate then', () => {
    const rules = [from('2027-12-01', 1000, 100)]
    expect(cappedPenalty('2027-12', [], [], rules)).toBe(0)
    const none = [debt('2027-09', -500), { ...debt('2027-09', 700), kind: 'penalty' as const }]
    expect(cappedPenalty('2027-12', none, [], rules)).toBe(0)
  })

  it('refuses an overdue day without a rate', () => {
    const rules = [from('2027-11-01', 1000, 100)]
    expect(() => cappedPenalty('2027-11', [debt('2027-09', 100)], [], rules)).toThrow(
      'rule-missing: penalty rate on 2027-10-21',
    )
  })
})

const months = monthsBetween('2027-05', '2028-12')
const amounts = fc.array(fc.integer({ min: -2000, max: 5000 }), { minLength: 1, maxLength: 6 })
const moneys = fc.array(
  fc.record({
    date: fc.constantFrom(
      ...monthsBetween('2027-08', '2028-08').flatMap((month) => [
        `${month}-01`,
        `${month}-21`,
        `${month}-28`,
      ]),
    ),
    amount: fc.integer({ min: 1, max: 3000 }),
  }),
  { maxLength: 6 },
)
const ledger = (values: readonly number[]) =>
  values.map((amount, index) => debt(`2027-0${String(index + 4)}`, amount))
const payments = (values: readonly { date: string; amount: number }[]) =>
  values.map((value, index) => paid(value.date, value.amount, String(index)))
const rate = fc.integer({ min: 1, max: 60_000 })
const capsOf = (values: readonly number[]) => total(values.map((value) => Math.max(value, 0)))

describe('cappedPenalty properties', () => {
  it('is penaltyFor before the cap and wherever the cap does not bind', async () => {
    await fc.assert(
      fc.property(amounts, moneys, rate, rate, (values, money, first, second) => {
        const charges = ledger(values)
        const received = payments(money)
        const rules = [
          from('2025-01-01', first),
          from('2027-08-15', second),
          from('2027-10-01', 1000, 100),
        ]
        const loose = [from('2025-01-01', first, 1_000_000), from('2027-08-15', second, 1_000_000)]
        for (const month of monthsBetween('2027-05', '2027-09')) {
          expect(cappedPenalty(month, charges, received, rules)).toBe(
            penaltyFor(month, charges, received, rules),
          )
        }
        for (const month of months.slice(0, 8)) {
          expect(cappedPenalty(month, charges, received, loose)).toBe(
            penaltyFor(month, charges, received, loose),
          )
        }
      }),
      { numRuns: 50 },
    )
  })

  it('never exceeds the caps summed over the months', async () => {
    await fc.assert(
      fc.property(amounts, moneys, rate, rate, (values, money, first, second) => {
        const rules = [from('2025-01-01', first, 100), from('2028-01-16', second, 100)]
        const billed = series(months, ledger(values), payments(money), rules)
        expect(total(billed)).toBeLessThanOrEqual(capsOf(values))
      }),
      { numRuns: 50 },
    )
  })

  it('reaches exactly the sum of the caps when nothing is paid', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 100, max: 5000 }), { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 10_000, max: 60_000 }),
        fc.integer({ min: 10_000, max: 60_000 }),
        (values, first, second) => {
          const rules = [from('2025-01-01', first, 100), from('2027-11-16', second, 100)]
          expect(total(series(months, ledger(values), [], rules))).toBe(total(values))
        },
      ),
      { numRuns: 50 },
    )
  })

  it('never takes back what was accrued before the cap began', async () => {
    await fc.assert(
      fc.property(amounts, moneys, rate, (values, money, value) => {
        const charges = ledger(values)
        const received = payments(money)
        const rules = [from('2025-01-01', value), from('2027-10-01', value, 100)]
        const before = total(
          monthsBetween('2027-05', '2027-09').map((month) =>
            penaltyFor(month, charges, received, rules),
          ),
        )
        const all = total(series(months, charges, received, rules))
        expect(all).toBeGreaterThanOrEqual(before)
        expect(all).toBeLessThanOrEqual(before + capsOf(values))
      }),
      { numRuns: 50 },
    )
  })
})
