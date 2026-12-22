import {
  firstDay,
  heatKey,
  lastDay,
  monthOf,
  nextMonth,
  type AccountPayment,
  type Apartment,
  type IndividualHeat,
  type PeriodInput,
} from '@kvartplata/domain'
import { asc, count, isNull, lt, lte, or } from 'drizzle-orm'
import type { Db, Tx } from '../client.ts'
import {
  accounts,
  apartmentFacts,
  apartments,
  appliedCorrections,
  corrections,
  heatReadings,
  inputChanges,
  paymentAllocations,
  payments,
  periods,
  receiptPayments,
  receipts,
  waterMeters,
  waterReadings,
} from '../schema/index.ts'
import { found } from './errors.ts'
import { meterChain, waterHistory } from './meters.ts'
import { loadRules } from './rules.ts'

export type CorrectionRow = typeof corrections.$inferSelect

/** Everything the receipts of a month are made from, read in a fixed order. */
async function readRows(db: Db | Tx, month: string) {
  return {
    rules: await loadRules(db),
    periods: await db.select().from(periods).orderBy(asc(periods.month)),
    apartments: await db.select().from(apartments).orderBy(asc(apartments.id)),
    facts: await db
      .select()
      .from(apartmentFacts)
      .orderBy(asc(apartmentFacts.apartmentId), asc(apartmentFacts.validFrom)),
    accounts: await db.select().from(accounts).orderBy(asc(accounts.id)),
    meters: await db.select().from(waterMeters).orderBy(asc(waterMeters.id)),
    readings: await db
      .select()
      .from(waterReadings)
      .where(lte(waterReadings.month, month))
      .orderBy(asc(waterReadings.id)),
    heat: await db
      .select()
      .from(heatReadings)
      .where(lte(heatReadings.month, month))
      .orderBy(asc(heatReadings.houseId), asc(heatReadings.month)),
    receipts: await db
      .select()
      .from(receipts)
      .where(lt(receipts.month, month))
      .orderBy(asc(receipts.month), asc(receipts.accountId)),
    payments: await db
      .select()
      .from(payments)
      .where(lte(payments.paidOn, lastDay(month)))
      .orderBy(asc(payments.id)),
    allocations: await db.select().from(paymentAllocations).orderBy(asc(paymentAllocations.id)),
    counted: await db.select().from(receiptPayments).orderBy(asc(receiptPayments.allocationId)),
    corrections: await db.select().from(corrections).orderBy(asc(corrections.id)),
    applied: await db
      .select()
      .from(appliedCorrections)
      .orderBy(asc(appliedCorrections.correctionId)),
  }
}

export interface Loaded {
  input: PeriodInput
  /** What the calculations since stage two need besides the input. */
  heat: IndividualHeat
  rows: Awaited<ReturnType<typeof readRows>>
}

/** Grows with every change of anything the receipts of the month are made from. */
export async function inputRevision(db: Db | Tx, month: string): Promise<number> {
  const [row] = await db
    .select({ changes: count() })
    .from(inputChanges)
    .where(or(isNull(inputChanges.month), lte(inputChanges.month, month)))
  return row?.changes ?? 0
}

/** A draft made at another revision no longer matches the data: it has to be calculated again. */
export async function isOutdated(db: Db | Tx, month: string, revision: number): Promise<boolean> {
  return revision !== (await inputRevision(db, month))
}

export async function loadPeriod(db: Db | Tx, month: string): Promise<Loaded> {
  const rows = await readRows(db, month)
  const firstMonth = found(rows.periods[0], 'period').month
  const grouped = <T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> => {
    const groups = new Map<string, T[]>()
    for (const item of items) {
      const group = groups.get(key(item))
      if (group) group.push(item)
      else groups.set(key(item), [item])
    }
    return groups
  }
  const facts = grouped(rows.facts, (row) => row.apartmentId)
  const owners = grouped(rows.accounts, (row) => row.apartmentId)
  const meters = grouped(rows.meters, (row) => `${row.apartmentId}/${row.service}`)
  const meterKey = new Map(rows.meters.map((row) => [row.id, `${row.apartmentId}/${row.service}`]))
  const readings = grouped(rows.readings, (row) => meterKey.get(row.meterId) ?? '')

  const periodApartments = rows.apartments.map((row) => {
    const apartment: Apartment = {
      id: row.id,
      number: row.number,
      facts: (facts.get(row.id) ?? []).map(({ validFrom, area, residents }) => ({
        validFrom,
        requiredEngine: 1,
        value: { area, residents },
      })),
      owners: (owners.get(row.id) ?? []).map((account) => ({
        validFrom: account.validFrom,
        requiredEngine: 1,
        value: { accountId: account.id },
      })),
    }
    const history = (service: 'water_cold' | 'water_hot') =>
      waterHistory(
        meters.get(`${row.id}/${service}`) ?? [],
        readings.get(`${row.id}/${service}`) ?? [],
        firstMonth,
        month,
      )
    return {
      apartment,
      houseId: row.houseId,
      water: { water_cold: history('water_cold'), water_hot: history('water_hot') },
    }
  })

  const heatMeters: IndividualHeat['meters'] = new Map(
    rows.apartments.flatMap((row) => {
      const chain = meters.get(`${row.id}/heat`) ?? []
      const [oldest] = meterChain(chain)
      if (!oldest) return []
      const installed = monthOf(oldest.installedOn)
      const history = waterHistory(chain, readings.get(`${row.id}/heat`) ?? [], firstMonth, month)
      const whole = oldest.installedOn === firstDay(installed)
      return [[row.id, { meteredFrom: whole ? installed : nextMonth(installed), history }]]
    }),
  )

  const paymentOf = new Map(rows.payments.map((row) => [row.id, row]))
  const counted = new Set(rows.counted.map((row) => row.allocationId))
  const money = new Map<string, AccountPayment[]>()
  for (const allocation of rows.allocations) {
    const payment = paymentOf.get(allocation.paymentId)
    if (!payment) continue
    const entry: AccountPayment = {
      id: allocation.id,
      date: payment.paidOn,
      reference: payment.bankReference,
      amount: allocation.amount,
      counted: counted.has(allocation.id),
    }
    const list = money.get(allocation.accountId)
    if (list) list.push(entry)
    else money.set(allocation.accountId, [entry])
  }

  return {
    input: {
      month,
      firstMonth,
      tariffs: rows.rules.tariffs,
      readingRules: rows.rules.readingRules,
      penaltyRules: rows.rules.penaltyRules,
      seasons: rows.rules.seasons,
      apartments: periodApartments,
      heat: new Map(rows.heat.map((row) => [heatKey(row.houseId, row.month), row.consumption])),
      closed: rows.receipts.map(({ month: closed, accountId, lines, total }) => ({
        month: closed,
        accountId,
        lines,
        total,
      })),
      payments: money,
    },
    heat: {
      billingRules: rows.rules.billingRules,
      readingRules: rows.rules.readingRules,
      meters: heatMeters,
      houseOf: new Map(rows.apartments.map((row) => [row.id, row.houseId])),
      month,
    },
    rows,
  }
}
