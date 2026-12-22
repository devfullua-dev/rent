import type { LocalDate, Month } from '@kvartplata/contracts'
import { daysOf, lastDay, monthsBetween } from './calendar.ts'
import { big, roundHalfUp } from './exact.ts'
import { monthOf } from './kyiv-time.ts'
import { replay, type Balance, type LedgerCharge, type LedgerPayment } from './ledger.ts'
import { penaltyFor, type PenaltyRules } from './penalty.ts'
import { valueAt, type Dated } from './rules.ts'

export interface CappedPenaltyRules extends PenaltyRules {
  /** The penalty of one period's debt stops at this percent of it; `null` or absent: no limit. */
  capPercent?: number | null
}

/** Accruals are counted in millionths of a kopiyka until a month is rounded. */
const SCALE = 1_000_000n

/**
 * The penalty of `month`, limited per period of debt where the rule of the day says so.
 *
 * "That debt" is the principal charged for the period, whatever has been paid of it since. What
 * each debt has already borne is not stored: it is found by walking all months from the first
 * overdue one. A month is still rounded once; its total is attributed to the debts by
 * differences of the rounded running sum, so no debt gets a kopiyka above its whole room.
 */
export function cappedPenalty(
  month: Month,
  charges: readonly LedgerCharge[],
  payments: readonly LedgerPayment[],
  rules: readonly Dated<CappedPenaltyRules>[],
): number {
  const until = lastDay(month)
  const mayCap = rules.some((rule) => rule.validFrom <= until && rule.value.capPercent != null)
  if (!mayCap) return penaltyFor(month, charges, payments, rules)

  const overdueFrom = charges
    .filter((charge) => charge.kind === 'principal' && charge.amount > 0)
    .map((charge) => charge.overdueOn)
    .sort()[0]
  if (overdueFrom === undefined) return 0

  // The balance changes only on these days.
  const changes = new Set<LocalDate>([
    ...charges.map((charge) => charge.dueOn),
    ...payments.map((payment) => payment.date),
  ])
  const at = replay(charges, payments)
  let balance: Balance | undefined
  /** Kopiykas of the earlier months, by the period of the debt. */
  const borne = new Map<Month, number>()
  let total = 0
  for (const current of monthsBetween(monthOf(overdueFrom), month)) {
    const accrued = new Map<Month, bigint>()
    for (const date of daysOf(current)) {
      if (!balance || changes.has(date)) balance = at(date)
      for (const debt of balance.debts) {
        if (debt.kind !== 'principal' || debt.overdueOn > date || debt.rest === 0) continue
        const rule: CappedPenaltyRules = valueAt(rules, date, 'penalty rate')
        const soFar = accrued.get(debt.period) ?? 0n
        let added = big(debt.rest) * big(rule.dailyRate)
        if (rule.capPercent != null) {
          const cap = (big(debt.amount) * big(rule.capPercent)) / 100n
          const room = (cap - big(borne.get(debt.period) ?? 0)) * SCALE - soFar
          if (added > room) added = room > 0n ? room : 0n
        }
        accrued.set(debt.period, soFar + added)
      }
    }
    let running = 0n
    total = 0
    for (const [period, exact] of accrued) {
      running += exact
      const reached = roundHalfUp(running, SCALE)
      borne.set(period, (borne.get(period) ?? 0) + reached - total)
      total = reached
    }
  }
  return total
}
