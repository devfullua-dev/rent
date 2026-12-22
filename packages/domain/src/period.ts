import type { Month } from '@kvartplata/contracts'
import { lastDay, monthsBetween, previousMonth } from './calendar.ts'
import {
  apartmentCharges,
  type Apartment,
  type ChargeLine,
  type Tariffs,
  type WaterService,
} from './charges.ts'
import { DomainError } from './errors.ts'
import { heatCharges, type Season } from './heat.ts'
import type { LedgerCharge, LedgerPayment } from './ledger.ts'
import { chargeOf, penaltyFor, type PenaltyRules } from './penalty.ts'
import {
  consumptionSeries,
  type MonthConsumption,
  type MonthVolume,
  type ReadingRules,
} from './readings.ts'
import {
  buildReceipt,
  recalculate,
  sumOf,
  type Billed,
  type Receipt,
  type ReceiptLine,
} from './receipt.ts'
import type { Dated } from './rules.ts'

export interface WaterHistory {
  /** Measured volume before the first month. */
  baseline: number
  months: readonly MonthVolume[]
}

export interface PeriodApartment {
  apartment: Apartment
  houseId: string
  water: Record<WaterService, WaterHistory>
}

/** Money of one account: a payment, its share of one, or the reversal of either. */
export interface AccountPayment {
  id: string
  /** The statement date; a reversal carries the date of what it reverses. */
  date: string
  reference: string
  amount: number
  /** Already shown by a closed receipt. */
  counted: boolean
}

export interface ClosedReceipt {
  month: Month
  accountId: string
  lines: readonly ReceiptLine[]
  total: number
}

export interface PeriodInput {
  month: Month
  /** The first month the system has receipts for. */
  firstMonth: Month
  tariffs: Tariffs
  readingRules: readonly Dated<ReadingRules>[]
  penaltyRules: readonly Dated<PenaltyRules>[]
  seasons: readonly Season[]
  apartments: readonly PeriodApartment[]
  /** Consumption of the house meters, keyed by `houseId/month`. */
  heat: ReadonlyMap<string, number>
  closed: readonly ClosedReceipt[]
  payments: ReadonlyMap<string, readonly AccountPayment[]>
}

export interface AccountReceipt extends Receipt {
  accountId: string
  /** The payments this receipt shows for the first time. */
  paymentIds: string[]
}

export const heatKey = (houseId: string, month: Month): string => `${houseId}/${month}`

/** The calculations a period is made of. New behaviour is a new set, not an edit of these. */
export interface Calculators {
  apartment: typeof apartmentCharges
  heat: typeof heatCharges
  penalty: typeof penaltyFor
}

export const STAGE_ONE: Calculators = {
  apartment: apartmentCharges,
  heat: heatCharges,
  penalty: penaltyFor,
}

/** Charges of every month up to the calculated one, from what is known now. */
function chargesByMonth(
  input: PeriodInput,
  calculators: Calculators,
): (month: Month) => ChargeLine[] {
  const months = monthsBetween(input.firstMonth, input.month)
  const series = input.apartments.map(({ apartment, water }) => {
    const of = (service: WaterService): Map<Month, MonthConsumption> =>
      new Map(
        consumptionSeries(water[service].baseline, water[service].months, input.readingRules).map(
          (entry) => [entry.month, entry],
        ),
      )
    return { apartment, water_cold: of('water_cold'), water_hot: of('water_hot') }
  })
  const houses = new Map<string, Apartment[]>()
  for (const { apartment, houseId } of input.apartments) {
    houses.set(houseId, [...(houses.get(houseId) ?? []), apartment])
  }
  const computed = new Map<Month, ChargeLine[]>()
  for (const month of months) {
    const lines = series.flatMap(({ apartment, water_cold, water_hot }) => {
      const cold = water_cold.get(month)
      const hot = water_hot.get(month)
      if (!cold || !hot) {
        throw new DomainError('invalid-input', `no water history of ${apartment.id} for ${month}`)
      }
      if (month === input.month && (cold.unknown || hot.unknown)) {
        throw new DomainError('no-history', `apartment ${String(apartment.number)} for ${month}`)
      }
      return calculators.apartment(
        month,
        { apartment, water: { water_cold: cold, water_hot: hot } },
        input.tariffs,
      )
    })
    for (const [houseId, apartments] of houses) {
      lines.push(
        ...calculators.heat({
          month,
          apartments,
          consumption: input.heat.get(heatKey(houseId, month)) ?? null,
          seasons: input.seasons,
          tariffs: input.tariffs,
        }),
      )
    }
    computed.set(month, lines)
  }
  return (month) => computed.get(month) ?? []
}

const subjectOf = (line: Pick<ChargeLine, 'service' | 'kind' | 'sourceMonth'>): string =>
  line.kind === 'service' ? line.service : `${line.service}:${line.sourceMonth}`

/** A closed receipt, as debts and as what was billed for which month. */
function ledgerOf(
  receipts: readonly ClosedReceipt[],
  rules: readonly Dated<PenaltyRules>[],
): LedgerCharge[] {
  return receipts.flatMap(({ month, lines }) => {
    const penalty = lines.filter(
      (line) =>
        line.type === 'penalty' || (line.type === 'recalculation' && line.subject === 'penalty'),
    )
    const principal = sumOf(lines) - sumOf(penalty)
    return [
      chargeOf(month, 'principal', principal, rules),
      chargeOf(month, 'penalty', sumOf(penalty), rules),
    ]
  })
}

function billedBy(receipts: readonly ClosedReceipt[]): Billed[] {
  return receipts.flatMap(({ accountId, month, lines }) =>
    lines.map((line): Billed => {
      const base = { accountId, amount: line.amount }
      if (line.type === 'charge') return { ...base, month, subject: subjectOf(line) }
      if (line.type === 'penalty') return { ...base, month, subject: 'penalty' }
      return { ...base, month: line.month, subject: line.subject }
    }),
  )
}

/** Payments as they stand now: a reversed one has never happened. */
function netPayments(payments: readonly AccountPayment[]): LedgerPayment[] {
  const net = new Map<string, LedgerPayment>()
  for (const { date, reference, amount } of payments) {
    const total = (net.get(reference)?.amount ?? 0) + amount
    net.set(reference, { date, reference, amount: total })
  }
  return [...net.values()].filter((payment) => payment.amount > 0)
}

export interface Calculation {
  receipts: AccountReceipt[]
}

/**
 * The receipts of `month`: its services, the penalty of the month before, the difference for
 * closed months and the money not shown yet. Closed receipts are only read.
 */
export function calculatePeriodReceipts(
  input: PeriodInput,
  calculators: Calculators = STAGE_ONE,
): Calculation {
  const { month, closed, penaltyRules } = input
  const charges = chargesByMonth(input, calculators)
  const accounts = new Set<string>([
    ...charges(month).map((line) => line.accountId),
    ...closed.map((receipt) => receipt.accountId),
    ...input.payments.keys(),
  ])
  const actual: Billed[] = []
  for (const closedMonth of new Set(closed.map((receipt) => receipt.month))) {
    for (const line of charges(closedMonth)) {
      actual.push({
        accountId: line.accountId,
        month: closedMonth,
        subject: subjectOf(line),
        amount: line.amount,
      })
    }
  }

  const prepared = [...accounts].sort().map((accountId) => {
    const own = closed
      .filter((receipt) => receipt.accountId === accountId)
      .sort((a, b) => (a.month < b.month ? -1 : 1))
    const payments = input.payments.get(accountId) ?? []
    const ledger = ledgerOf(own, penaltyRules)
    const money = netPayments(payments)
    const penaltyOf = (receiptMonth: Month): number =>
      receiptMonth <= input.firstMonth
        ? 0
        : calculators.penalty(previousMonth(receiptMonth), ledger, money, penaltyRules)
    for (const receipt of own) {
      actual.push({
        accountId,
        month: receipt.month,
        subject: 'penalty',
        amount: penaltyOf(receipt.month),
      })
    }
    return { accountId, own, payments, penalty: penaltyOf(month) }
  })

  const recalculations = recalculate(billedBy(closed), actual)
  const end = lastDay(month)
  const receipts = prepared.flatMap(({ accountId, own, payments, penalty }) => {
    const lines: ReceiptLine[] = charges(month)
      .filter((line) => line.accountId === accountId)
      .map(({ service, kind, sourceMonth, amount, estimated }) => ({
        type: 'charge',
        service,
        kind,
        sourceMonth,
        amount,
        estimated,
      }))
    if (penalty !== 0) lines.push({ type: 'penalty', month: previousMonth(month), amount: penalty })
    for (const item of recalculations.filter((entry) => entry.accountId === accountId)) {
      lines.push({
        type: 'recalculation',
        subject: item.subject,
        month: item.month,
        amount: item.amount,
        references: [],
      })
    }
    const fresh = payments.filter((payment) => !payment.counted && payment.date <= end)
    const opening = own.at(-1)?.total ?? 0
    if (lines.length === 0 && opening === 0 && fresh.length === 0) return []
    return [
      {
        accountId,
        paymentIds: fresh.map((payment) => payment.id),
        ...buildReceipt(opening, fresh, lines),
      },
    ]
  })
  return { receipts }
}
