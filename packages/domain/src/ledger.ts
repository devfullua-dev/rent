import type { LocalDate, Month } from '@kvartplata/contracts'

/** Something billed to one account. A negative amount is money returned to the account. */
export interface LedgerCharge {
  period: Month
  kind: 'principal' | 'penalty'
  amount: number
  /** The day from which payments can cover it. */
  dueOn: LocalDate
  /** The first day on which an unpaid rest is overdue. */
  overdueOn: LocalDate
}

export interface LedgerPayment {
  date: LocalDate
  reference: string
  /** Net of reversals. */
  amount: number
}

export interface Debt extends LedgerCharge {
  rest: number
}

export interface Balance {
  debts: Debt[]
  /** Money not used yet; it covers the next charges. */
  credit: number
}

interface Event {
  date: LocalDate
  order: string
  charge?: LedgerCharge
  money: number
}

function events(
  charges: readonly LedgerCharge[],
  payments: readonly LedgerPayment[],
): Event[] {
  return [
    ...charges.map((charge) => ({
      date: charge.dueOn,
      order: `0${charge.period}${charge.kind === 'principal' ? '0' : '1'}`,
      ...(charge.amount > 0 ? { charge } : {}),
      money: charge.amount < 0 ? -charge.amount : 0,
    })),
    ...payments.map((payment) => ({
      date: payment.date,
      order: `1${payment.reference}`,
      money: payment.amount,
    })),
  ].sort((a, b) =>
    a.date === b.date ? compare(a.order, b.order) : compare(a.date, b.date),
  )
}

const compare = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

/** Principal from the oldest period to the newest, penalties after all principal. */
function repaymentOrder(a: Debt, b: Debt): number {
  if (a.kind !== b.kind) return a.kind === 'principal' ? -1 : 1
  return compare(a.period, b.period)
}

function cover(balance: Balance): void {
  for (const debt of [...balance.debts].sort(repaymentOrder)) {
    const part = Math.min(debt.rest, balance.credit)
    debt.rest -= part
    balance.credit -= part
  }
}

/**
 * Replays the account day by day. Nothing about who paid what is stored: the result depends only
 * on the dates and references of the payments, not on the order in which files were loaded.
 */
export function replay(
  charges: readonly LedgerCharge[],
  payments: readonly LedgerPayment[],
): (asOf: LocalDate) => Balance {
  const sorted = events(charges, payments)
  const balance: Balance = { debts: [], credit: 0 }
  let next = 0
  let reached = ''
  return (asOf) => {
    if (asOf < reached) throw new RangeError('a replay only moves forward')
    reached = asOf
    for (let event = sorted[next]; event && event.date <= asOf; event = sorted[next]) {
      if (event.charge) balance.debts.push({ ...event.charge, rest: event.charge.amount })
      balance.credit += event.money
      cover(balance)
      next += 1
    }
    return { debts: balance.debts.map((debt) => ({ ...debt })), credit: balance.credit }
  }
}
