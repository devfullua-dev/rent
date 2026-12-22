import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { daysOf, monthsBetween } from './calendar.ts'
import { replay, type LedgerCharge, type LedgerPayment } from './ledger.ts'
import { chargeOf, penaltyFor, type PenaltyRules } from './penalty.ts'
import type { Dated } from './rules.ts'

const rules: Dated<PenaltyRules>[] = [
  { validFrom: '2025-01-01', requiredEngine: 1, value: { dailyRate: 1000, overdueDay: 21 } },
]
const balanceOn = (charges: LedgerCharge[], payments: LedgerPayment[], asOf: string) =>
  replay(charges, payments)(asOf)
const dates = monthsBetween('2027-01', '2027-09').flatMap(daysOf)
const day = (offset: number): string => dates[offset] ?? '2027-09-30'
const debt = (period: string, amount: number) => chargeOf(period, 'principal', amount, rules)
const fine = (period: string, amount: number) => chargeOf(period, 'penalty', amount, rules)
const paid = (date: string, amount: number, reference = date): LedgerPayment => ({
  date,
  amount,
  reference,
})
const rests = (charges: LedgerCharge[], payments: LedgerPayment[], asOf: string) => {
  const balance = balanceOn(charges, payments, asOf)
  return [balance.debts.map((item) => [item.period, item.kind, item.rest]), balance.credit]
}

describe('ledger', () => {
  it('dates a charge by its period', () => {
    expect(debt('2026-12', 500)).toEqual({
      period: '2026-12',
      kind: 'principal',
      amount: 500,
      dueOn: '2027-01-01',
      overdueOn: '2027-01-21',
    })
  })

  it('covers the oldest principal first and penalties last', () => {
    const charges = [debt('2027-02', 300), fine('2027-01', 50), debt('2027-01', 200)]
    expect(rests(charges, [paid('2027-03-05', 250)], '2027-03-05')).toEqual([
      [
        ['2027-01', 'principal', 0],
        ['2027-01', 'penalty', 50],
        ['2027-02', 'principal', 250],
      ],
      0,
    ])
    expect(rests(charges, [paid('2027-03-05', 520)], '2027-03-05')).toEqual([
      [
        ['2027-01', 'principal', 0],
        ['2027-01', 'penalty', 30],
        ['2027-02', 'principal', 0],
      ],
      0,
    ])
  })

  it('carries money paid in advance to the next period', () => {
    const charges = [debt('2027-01', 100), debt('2027-02', 100)]
    const payments = [paid('2027-01-10', 150)]
    expect(rests(charges, payments, '2027-01-31')).toEqual([[], 150])
    expect(rests(charges, payments, '2027-02-01')).toEqual([[['2027-01', 'principal', 0]], 50])
    expect(rests(charges, payments, '2027-03-01')).toEqual([
      [
        ['2027-01', 'principal', 0],
        ['2027-02', 'principal', 50],
      ],
      0,
    ])
  })

  it('treats money returned by a recalculation as credit from its period on', () => {
    const charges = [debt('2027-01', 100), debt('2027-02', -30)]
    expect(rests(charges, [], '2027-02-28')).toEqual([[['2027-01', 'principal', 100]], 0])
    expect(rests(charges, [], '2027-03-01')).toEqual([[['2027-01', 'principal', 70]], 0])
    expect(rests([debt('2027-01', 0)], [], '2027-02-01')).toEqual([[], 0])
  })

  it('moves only forward', () => {
    const at = replay([], [])
    expect(at('2027-03-01')).toEqual({ debts: [], credit: 0 })
    expect(at('2027-03-01')).toEqual({ debts: [], credit: 0 })
    expect(() => at('2027-02-28')).toThrow(RangeError)
  })

  it('never pays a newer period while an older one is owed, in any loading order', async () => {
    const amount = fc.integer({ min: -5000, max: 20_000 })
    const payment = fc.record({
      offset: fc.integer({ min: 0, max: 200 }),
      amount: fc.integer({ min: 1, max: 30_000 }),
    })
    await fc.assert(
      fc.property(
        fc.array(amount, { minLength: 1, maxLength: 6 }),
        fc.array(payment, { maxLength: 10 }),
        fc.integer({ min: 0, max: 250 }),
        fc.integer(),
        (amounts, raw, after, seed) => {
          const months = monthsBetween('2027-01', `2027-0${String(amounts.length)}`)
          const charges = months.map((month, index) => debt(month, amounts[index] ?? 0))
          const payments = raw.map((item, index) =>
            paid(day(item.offset), item.amount, `r${String(index)}`),
          )
          const asOf = day(after)
          const balance = balanceOn(charges, payments, asOf)
          let owedBefore = false
          for (const item of [...balance.debts].sort((a, b) => (a.period < b.period ? -1 : 1))) {
            expect(item.rest).toBeGreaterThanOrEqual(0)
            if (owedBefore) expect(item.rest).toBe(item.amount)
            owedBefore ||= item.rest > 0
          }
          if (balance.credit > 0) expect(balance.debts.every((item) => item.rest === 0)).toBe(true)

          const rotation = Math.abs(seed) % (payments.length + 1)
          const shuffled = [...payments.slice(rotation), ...payments.slice(0, rotation)].reverse()
          expect(balanceOn([...charges].reverse(), shuffled, asOf)).toEqual(balance)
        },
      ),
    )
  })
})

describe('penaltyFor', () => {
  // January debt of 1000.00, overdue from 21 February, 0.1% a day
  const charges = [debt('2027-01', 100_000)]

  it('starts on the 21st of the next month', () => {
    expect(penaltyFor('2027-01', charges, [], rules)).toBe(0)
    expect(penaltyFor('2027-02', charges, [], rules)).toBe(8 * 100)
    expect(penaltyFor('2027-03', charges, [], rules)).toBe(31 * 100)
  })

  it('counts neither the payment day nor the days after it', () => {
    const full = [paid('2027-02-23', 100_000)]
    expect(penaltyFor('2027-02', charges, full, rules)).toBe(2 * 100)
    const half = [paid('2027-02-23', 50_000)]
    expect(penaltyFor('2027-02', charges, half, rules)).toBe(2 * 100 + 6 * 50)
  })

  it('takes the rate of each day and rounds the month once', () => {
    const changing = [
      ...rules,
      { validFrom: '2027-02-25', requiredEngine: 1, value: { dailyRate: 333, overdueDay: 21 } },
    ]
    // 4 days at 1000 and 4 at 333 millionths of 1000.01
    expect(penaltyFor('2027-02', [debt('2027-01', 100_001)], [], changing)).toBe(533)
  })

  it('charges nothing on penalties', () => {
    expect(penaltyFor('2027-03', [fine('2027-01', 100_000)], [], rules)).toBe(0)
  })

  it('refuses to guess a missing rate', () => {
    expect(() => penaltyFor('2027-02', charges, [], [])).toThrow('rule-missing')
  })
})
