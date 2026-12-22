import type { ReceiptView } from '@kvartplata/contracts'
import { describe, expect, it } from 'vitest'
import { formatter } from './format.ts'
import { translator, type Translate } from './i18n.ts'
import { receiptRows } from './receipt-rows.ts'

const receipt: ReceiptView = {
  accountId: '00000000-0000-4000-8000-000000000001',
  accountNumber: '0001',
  ownerName: 'Owner',
  address: 'Street',
  apartment: 1,
  month: '2026-11',
  closed: true,
  stale: false,
  openingDebt: 500,
  payments: 300,
  total: 1234,
  lines: [
    { type: 'penalty', month: '2026-10', amount: 4 },
    { type: 'charge', service: 'water_cold', kind: 'service', amount: 1000 },
    { type: 'recalculation', subject: 'water_hot:2026-07', month: '2026-09', amount: 20 },
    { type: 'subsidy-of-tomorrow', amount: 10 },
  ],
}

const stub: Translate = (key, values) => [key, ...Object.values(values ?? {})].join('|')

describe('rows of a receipt', () => {
  const rows = receiptRows(translator('en'), formatter('en'), receipt)

  it('keeps every line, unknown types included, and adds up to the total', () => {
    expect(rows).toHaveLength(receipt.lines.length + 2)
    expect(rows.reduce((sum, row) => sum + row.amount, 0)).toBe(receipt.total)
  })

  it('puts services first, then the debt and the payments', () => {
    expect(rows.map((row) => row.amount)).toEqual([1000, 500, -300, 4, 20, 10])
  })

  it('names a recalculated true-up and what caused it', () => {
    const [recalculation] = receiptRows(stub, formatter('en'), {
      ...receipt,
      lines: [
        {
          type: 'recalculation',
          subject: 'water_hot:2026-07',
          month: '2026-09',
          amount: 20,
          references: ['c1'],
        },
      ],
    }).slice(-1)
    expect(recalculation?.label).toContain('receipt.trueUp|')
    expect(recalculation?.notes).toEqual(['receipt.byCorrection|c1'])
  })
})
