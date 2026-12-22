import type { Month } from '@kvartplata/contracts'
import type { ChargeLine } from './charges.ts'

export interface Recalculation {
  accountId: string
  /** A service or `penalty`. */
  subject: string
  /** The closed month being corrected. */
  month: Month
  amount: number
}

/** What an account was, or should have been, billed for a month and a subject. */
export interface Billed {
  accountId: string
  subject: string
  month: Month
  amount: number
}

const keyOf = (item: Billed): string => `${item.accountId}|${item.month}|${item.subject}`

/**
 * The difference between what closed months should cost now and everything already billed for
 * them, earlier recalculations included, so that a second correction is not counted twice.
 */
export function recalculate(
  billed: readonly Billed[],
  actual: readonly Billed[],
): Recalculation[] {
  const totals = new Map<string, Recalculation>()
  const add = (item: Billed, sign: 1 | -1): void => {
    const key = keyOf(item)
    const entry = totals.get(key)
    const amount = (entry?.amount ?? 0) + sign * item.amount
    totals.set(key, {
      accountId: item.accountId,
      subject: item.subject,
      month: item.month,
      amount,
    })
  }
  for (const item of actual) add(item, 1)
  for (const item of billed) add(item, -1)
  return [...totals]
    .filter(([, item]) => item.amount !== 0)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, item]) => item)
}

export type ReceiptLine =
  | ({ type: 'charge' } & Pick<
      ChargeLine,
      'service' | 'kind' | 'sourceMonth' | 'amount' | 'estimated'
    >)
  | { type: 'penalty'; month: Month; amount: number }
  | { type: 'recalculation'; subject: string; month: Month; amount: number; references: string[] }

export interface Receipt {
  /** Debt left by the previous receipt; negative for money paid in advance. */
  openingDebt: number
  /** Payments not shown by an earlier receipt, reversals negative. */
  payments: number
  lines: ReceiptLine[]
  total: number
}

export function sumOf(items: readonly { amount: number }[]): number {
  return items.reduce((sum, item) => sum + item.amount, 0)
}

export function buildReceipt(
  openingDebt: number,
  payments: readonly { amount: number }[],
  lines: ReceiptLine[],
): Receipt {
  const paid = sumOf(payments)
  return { openingDebt, payments: paid, lines, total: openingDebt - paid + sumOf(lines) }
}
