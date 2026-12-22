import { describe, expect, it } from 'vitest'
import type { Tariffs } from './charges.ts'
import {
  calculatePeriodReceipts,
  heatKey,
  STAGE_ONE,
  type AccountPayment,
  type ClosedReceipt,
  type PeriodInput,
} from './period.ts'
import type { Dated } from './rules.ts'

const from = <T>(validFrom: string, value: T): Dated<T> => ({
  validFrom,
  requiredEngine: 1,
  value,
})
const tariffs: Tariffs = {
  maintenance: [from('2025-01-01', 1000)],
  water_cold: [from('2025-01-01', 2000)],
  water_hot: [from('2025-01-01', 5000)],
  waste: [from('2025-01-01', 3000)],
  heat: [from('2025-01-01', 10_000)],
}
const history = (baseline: number, ...volumes: (number | null)[]) => ({
  baseline,
  months: volumes.map((volume, index) => ({ month: `2027-0${String(index + 1)}`, volume })),
})

interface Options {
  month: string
  cold?: (number | null)[]
  area?: number
  closed?: ClosedReceipt[]
  payments?: AccountPayment[]
}

const input = ({
  month,
  cold = [1000, 2000, 3000],
  area = 5000,
  closed = [],
  payments = [],
}: Options): PeriodInput => {
  const count = Number(month.slice(5))
  return {
    month,
    firstMonth: '2027-01',
    tariffs,
    readingRules: [
      from('2025-01-01', {
        windowFromDay: 20,
        windowToDay: 25,
        anomalyFactor: 3,
        averageMonths: 3,
      }),
    ],
    penaltyRules: [from('2025-01-01', { dailyRate: 1000, overdueDay: 21 })],
    seasons: [{ startsOn: '2027-01-01', endsOn: '2027-01-31' }],
    apartments: [
      {
        apartment: {
          id: 'a',
          number: 1,
          facts: [from('2025-01-01', { area, residents: 1 })],
          owners: [from('2025-01-01', { accountId: 'u' })],
        },
        houseId: 'h',
        water: {
          water_cold: history(0, ...cold.slice(0, count)),
          water_hot: history(0, ...[0, 0, 0].slice(0, count)),
        },
      },
    ],
    heat: new Map([[heatKey('h', '2027-01'), 1000]]),
    closed,
    payments: new Map(payments.length > 0 ? [['u', payments]] : []),
  }
}

const close = (options: Options): ClosedReceipt => {
  const [receipt] = calculatePeriodReceipts(input(options)).receipts
  if (!receipt) throw new Error('no receipt')
  return { month: options.month, accountId: 'u', lines: receipt.lines, total: receipt.total }
}
const payment = (date: string, amount: number, counted = false): AccountPayment => ({
  id: `p-${date}`,
  date,
  reference: `r-${date}`,
  amount,
  counted,
})

// 500.00 maintenance, 20.00 water, 30.00 waste, 100.00 of heat in January
const january = close({ month: '2027-01' })
const february = close({ month: '2027-02', closed: [january] })

describe('calculatePeriodReceipts', () => {
  it('bills the services of the month', () => {
    expect(january.total).toBe(65_000)
    expect(january.lines.map((line) => line.amount)).toEqual([50_000, 2000, 0, 3000, 10_000])
    expect(february.total).toBe(65_000 + 55_000)
  })

  it('adds the penalty of the previous month from the 21st', () => {
    const [march] = calculatePeriodReceipts(
      input({ month: '2027-03', closed: [january, february] }),
    ).receipts
    // January debt of 650.00 overdue for 8 days of February
    expect(march?.lines.filter((line) => line.type === 'penalty')).toEqual([
      { type: 'penalty', month: '2027-02', amount: 520 },
    ])
    expect(march?.openingDebt).toBe(120_000)
    expect(march?.total).toBe(120_000 + 55_000 + 520)
  })

  it('shows payments once and carries an overpayment', () => {
    const [second] = calculatePeriodReceipts(
      input({
        month: '2027-02',
        closed: [january],
        payments: [
          payment('2027-01-05', 10, true),
          payment('2027-02-10', 200_000),
          payment('2027-03-01', 5),
        ],
      }),
    ).receipts
    expect(second?.paymentIds).toEqual(['p-2027-02-10'])
    expect(second?.payments).toBe(200_000)
    expect(second?.total).toBe(65_000 + 55_000 - 200_000)
  })

  it('puts the difference for a corrected closed month into the open one, once', () => {
    const corrected = { month: '2027-03', cold: [1500, 2000, 3000], closed: [january, february] }
    const march = close(corrected)
    const differences = march.lines.filter((line) => line.type === 'recalculation')
    expect(differences.map((line) => [line.month, line.subject, line.amount])).toEqual([
      ['2027-01', 'water_cold', 1000],
      ['2027-02', 'water_cold', -1000],
    ])
    const [april] = calculatePeriodReceipts(
      input({ ...corrected, month: '2027-03', closed: [january, february] }),
    ).receipts
    expect(april?.total).toBe(march.total)
    const next = calculatePeriodReceipts({
      ...input({ month: '2027-03', cold: [1500, 2000, 3000] }),
      month: '2027-03',
      closed: [january, february, march],
    }).receipts[0]
    expect(next?.lines.filter((line) => line.type === 'recalculation')).toEqual([])
  })

  it('returns a penalty when a payment turns out to be earlier', () => {
    const march = close({ month: '2027-03', closed: [january, february] })
    const [again] = calculatePeriodReceipts(
      input({
        month: '2027-03',
        closed: [january, february, { ...march, month: '2027-03' }],
        payments: [payment('2027-02-01', 65_000)],
      }),
    ).receipts
    expect(again?.lines.filter((line) => line.type === 'recalculation')).toEqual([
      { type: 'recalculation', subject: 'penalty', month: '2027-03', amount: -520, references: [] },
    ])
  })

  it('settles an estimate with its own subject', () => {
    const [march] = calculatePeriodReceipts(
      input({ month: '2027-03', cold: [1000, null, 4000], closed: [january] }),
    ).receipts
    // 3.000 m³ over February and March: 1.424 is February's share, 1.000 was estimated
    expect(march?.lines.filter((line) => line.type === 'charge' && line.kind === 'true-up')).toEqual(
      [
        {
          type: 'charge',
          service: 'water_cold',
          kind: 'true-up',
          sourceMonth: '2027-02',
          amount: 848,
          estimated: false,
        },
      ],
    )
  })

  it('forgets a reversed payment but still shows its reversal', () => {
    const reversed = { ...payment('2027-01-05', 65_000, true), id: 'p', reference: 'r' }
    const [march] = calculatePeriodReceipts(
      input({
        month: '2027-03',
        closed: [january, february],
        payments: [reversed, { ...reversed, id: 'q', amount: -65_000, counted: false }],
      }),
    ).receipts
    expect(march?.payments).toBe(-65_000)
    expect(march?.lines.filter((line) => line.type === 'penalty')).toEqual([
      { type: 'penalty', month: '2027-02', amount: 520 },
    ])
  })

  it('takes other calculators without a change of its own', () => {
    const [receipt] = calculatePeriodReceipts(input({ month: '2027-01' }), {
      ...STAGE_ONE,
      heat: () => [],
    }).receipts
    expect(receipt?.total).toBe(55_000)
  })

  it('cannot bill a month it cannot estimate', () => {
    const unread = input({ month: '2027-01', cold: [null] })
    expect(() => calculatePeriodReceipts(unread)).toThrow('no-history: apartment 1 for 2027-01')
  })

  it('refuses incomplete water histories and skips silent accounts', () => {
    const broken = input({ month: '2027-02', cold: [1000] })
    expect(() => calculatePeriodReceipts(broken)).toThrow('no water history of a for 2027-02')
    const empty = input({ month: '2027-01' })
    expect(calculatePeriodReceipts({ ...empty, apartments: [] }).receipts).toEqual([])
    expect(
      calculatePeriodReceipts({ ...empty, apartments: [], payments: new Map([['u', []]]) })
        .receipts,
    ).toEqual([])
  })
})
