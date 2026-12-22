import type { ReceiptView } from '@kvartplata/contracts'
import { describe, expect, it } from 'vitest'
import { csvRows, textCell } from './csv.ts'

const receipt: ReceiptView = {
  accountId: '11111111-1111-4111-8111-111111111111',
  accountNumber: '0001',
  ownerName: '=HYPERLINK("x")',
  address: 'вул. Садова, 1',
  apartment: 7,
  month: '2026-11',
  closed: true,
  stale: false,
  openingDebt: -5,
  payments: 100_000,
  lines: [
    { type: 'penalty', month: '2026-10', amount: 7 },
    { type: 'charge', service: 'maintenance', kind: 'service', amount: 123_456 },
    { type: 'recalculation', subject: 'heat', month: '2026-09', amount: -200 },
    { type: 'recalculation', subject: 'waste', month: '2026-09', amount: 50 },
  ],
  total: 23_308,
}

describe('receipts CSV', () => {
  it('keeps text from being run as a formula', () => {
    for (const start of ['=', '+', '-', '@', '\t', '\r']) {
      expect(textCell(`${start}1`)).toBe(`"'${start}1"`)
    }
    expect(textCell('a "b", c')).toBe('"a ""b"", c"')
  })

  it('writes exact amounts, a column per kind of line', () => {
    const [header, first, ...rest] = [...csvRows([receipt], (key) => key)]
    expect(rest).toEqual([])
    // Eight fixed columns before the lines, three kinds of line, the total and the estimate mark.
    expect(header?.split(',')).toHaveLength(13)
    expect(first).toBe(
      '"2026-11","0001","\'=HYPERLINK(""x"")","вул. Садова, 1","7","period.csv.closed",' +
        '"-0.05","1000.00","1234.56","0.07","-1.50","233.08","period.no"\r\n',
    )
  })

  it('leaves a missing line empty', () => {
    const bare = { ...receipt, lines: [] }
    const rows = [...csvRows([receipt, bare], (key) => key)]
    expect(rows[2]).toContain('"1000.00","","","",')
  })
})
