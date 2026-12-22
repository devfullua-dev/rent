import type { Month } from '@kvartplata/contracts'
import { daysOf, firstDay } from './calendar.ts'
import { big, roundHalfUp } from './exact.ts'
import { dateInMonth, nextMonth } from './kyiv-time.ts'
import { replay, type LedgerCharge, type LedgerPayment } from './ledger.ts'
import { valueAt, type Dated } from './rules.ts'

export interface PenaltyRules {
  /** Millionths of the overdue debt per day. */
  dailyRate: number
  /** The debt of a period is overdue from this day of the next month. */
  overdueDay: number
}

/** A charge billed in the receipt of `period`: payable from the next month. */
export function chargeOf(
  period: Month,
  kind: LedgerCharge['kind'],
  amount: number,
  rules: readonly Dated<PenaltyRules>[],
): LedgerCharge {
  const following = nextMonth(period)
  const dueOn = firstDay(following)
  const { overdueDay } = valueAt(rules, dueOn, 'penalty rules')
  return { period, kind, amount, dueOn, overdueOn: dateInMonth(following, overdueDay) }
}

/**
 * The penalty accrued during `month`: for every day the overdue principal left at the end of
 * the day times the rate of that day. Penalties never bear penalties. Rounded once.
 */
export function penaltyFor(
  month: Month,
  charges: readonly LedgerCharge[],
  payments: readonly LedgerPayment[],
  rules: readonly Dated<PenaltyRules>[],
): number {
  const at = replay(charges, payments)
  let numerator = 0n
  for (const date of daysOf(month)) {
    const overdue = at(date).debts.reduce(
      (sum, debt) =>
        debt.kind === 'principal' && debt.overdueOn <= date ? sum + debt.rest : sum,
      0,
    )
    if (overdue > 0) {
      numerator += big(overdue) * big(valueAt(rules, date, 'penalty rate').dailyRate)
    }
  }
  return roundHalfUp(numerator, 1_000_000n)
}
