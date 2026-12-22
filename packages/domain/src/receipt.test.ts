import { describe, expect, it } from 'vitest'
import { buildReceipt, recalculate, sumOf, type Billed, type ReceiptLine } from './receipt.ts'

const billed = (amount: number, subject = 'heat', month = '2027-01', accountId = 'a'): Billed => ({
  accountId,
  subject,
  month,
  amount,
})

describe('recalculate', () => {
  it('returns only the differences, ordered', () => {
    expect(
      recalculate(
        [billed(100), billed(50, 'waste'), billed(70, 'heat', '2027-02')],
        [billed(130), billed(50, 'waste'), billed(20, 'heat', '2027-01', 'b')],
      ),
    ).toEqual([billed(30), billed(-70, 'heat', '2027-02'), billed(20, 'heat', '2027-01', 'b')])
  })

  it('counts earlier recalculations as billed', () => {
    expect(recalculate([billed(100), billed(30)], [billed(130)])).toEqual([])
    expect(recalculate([billed(100), billed(30)], [billed(100), billed(10)])).toEqual([billed(-20)])
  })
})

describe('buildReceipt', () => {
  it('adds the lines to the debt and subtracts the payments', () => {
    const lines: ReceiptLine[] = [
      { type: 'penalty', month: '2027-01', amount: 7 },
      {
        type: 'recalculation',
        subject: 'heat',
        month: '2026-12',
        amount: -2,
        references: ['c'],
      },
    ]
    expect(buildReceipt(1000, [{ amount: 400 }, { amount: -100 }], lines)).toEqual({
      openingDebt: 1000,
      payments: 300,
      lines,
      total: 705,
    })
    expect(sumOf([])).toBe(0)
  })
})
