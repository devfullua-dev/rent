/** What an owner sees. Money is read from what the worker stored, never calculated here. */
import { kyivDate, submissionWindow } from '@kvartplata/domain'
import { and, asc, desc, eq, inArray, isNull, lte } from 'drizzle-orm'
import type { Db, Tx } from '../client.ts'
import {
  accounts,
  apartments,
  draftReceipts,
  houses,
  paymentAllocations,
  payments,
  periodDrafts,
  periods,
  receiptPayments,
  receipts,
  waterMeters,
  waterReadings,
} from '../schema/index.ts'
import { isOutdated } from './inputs.ts'
import type { ReadingRow } from './meters.ts'
import { loadRules } from './rules.ts'

/** Who holds each of these apartments on a day: its newest account that has started. */
export async function holdersOn(
  db: Db | Tx,
  apartmentIds: readonly string[],
  today: string,
): Promise<Map<string, { accountId: string; userId: string }>> {
  const rows = await db
    .select()
    .from(accounts)
    .where(and(inArray(accounts.apartmentId, [...apartmentIds]), lte(accounts.validFrom, today)))
    .orderBy(asc(accounts.validFrom))
  return new Map(rows.map((row) => [row.apartmentId, { accountId: row.id, userId: row.userId }]))
}

/** What the meter showed last before a month: its accepted reading, else the value it began at. */
export function shownBefore(
  meter: { id: string; initialValue: number },
  readings: readonly ReadingRow[],
  month: string,
): number {
  let last: ReadingRow | undefined
  for (const row of readings) {
    if (row.meterId !== meter.id || row.status !== 'accepted' || row.month >= month) continue
    const newer =
      !last || row.month > last.month || (row.month === last.month && row.version > last.version)
    if (newer) last = row
  }
  return last?.value ?? meter.initialValue
}

async function accountRows(db: Db | Tx, userId: string) {
  return db
    .select({ account: accounts, apartment: apartments, address: houses.address })
    .from(accounts)
    .innerJoin(apartments, eq(apartments.id, accounts.apartmentId))
    .innerJoin(houses, eq(houses.id, apartments.houseId))
    .where(eq(accounts.userId, userId))
    .orderBy(asc(accounts.number))
}

export async function ownerAccounts(db: Db, userId: string, now: Date) {
  // One snapshot: a period closing meanwhile must not count a payment twice or lose it.
  return db.transaction(
    async (tx) => {
      const rows = await accountRows(tx, userId)
      const ids = rows.map((row) => row.account.id)
      const holders = await holdersOn(
        tx,
        rows.map((row) => row.apartment.id),
        kyivDate(now),
      )
      const closed = await tx
        .select()
        .from(receipts)
        .where(inArray(receipts.accountId, ids))
        .orderBy(asc(receipts.month))
      const unshown = await tx
        .select({ accountId: paymentAllocations.accountId, amount: paymentAllocations.amount })
        .from(paymentAllocations)
        .leftJoin(receiptPayments, eq(receiptPayments.allocationId, paymentAllocations.id))
        .where(
          and(inArray(paymentAllocations.accountId, ids), isNull(receiptPayments.allocationId)),
        )
      // Only the earliest open month can have been calculated.
      const [open] = await tx
        .select({ month: periods.month, revision: periodDrafts.inputRevision })
        .from(periods)
        .innerJoin(periodDrafts, eq(periodDrafts.month, periods.month))
        .where(eq(periods.status, 'open'))
        .orderBy(asc(periods.month))
        .limit(1)
      const drafts = open
        ? await tx
            .select()
            .from(draftReceipts)
            .where(
              and(eq(draftReceipts.month, open.month), inArray(draftReceipts.accountId, ids)),
            )
        : []
      const stale = open ? await isOutdated(tx, open.month, open.revision) : false
      const penaltyOf = (lines: (typeof receipts.$inferSelect)['lines']): number =>
        lines.reduce((sum, line) => (line.type === 'penalty' ? sum + line.amount : sum), 0)

      return rows.map(({ account, apartment, address }) => {
        const last = closed.filter((row) => row.accountId === account.id).at(-1)
        const draft = drafts.find((row) => row.accountId === account.id)
        const paidSince = unshown
          .filter((row) => row.accountId === account.id)
          .reduce((sum, row) => sum + row.amount, 0)
        return {
          accountId: account.id,
          number: account.number,
          address,
          apartment: apartment.number,
          validFrom: account.validFrom,
          current: holders.get(apartment.id)?.accountId === account.id,
          billed: last
            ? { month: last.month, total: last.total, penalty: penaltyOf(last.lines) }
            : null,
          paidSince,
          balance: (last?.total ?? 0) - paidSince,
          draft: draft
            ? { month: draft.month, total: draft.total, penalty: penaltyOf(draft.lines), stale }
            : null,
        }
      })
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  )
}

/** The submission window and the working meters of the apartments the owner holds today. */
export async function ownerMeters(db: Db, userId: string, now: Date) {
  const today = kyivDate(now)
  const window = submissionWindow((await loadRules(db)).readingRules, today)
  const rows = await accountRows(db, userId)
  const holders = await holdersOn(
    db,
    rows.map((row) => row.apartment.id),
    today,
  )
  const held = rows.filter((row) => holders.get(row.apartment.id)?.accountId === row.account.id)
  const meters = await db
    .select()
    .from(waterMeters)
    .where(
      and(
        inArray(waterMeters.apartmentId, held.map((row) => row.apartment.id)),
        isNull(waterMeters.removedOn),
      ),
    )
    .orderBy(asc(waterMeters.service))
  const readings = await db
    .select()
    .from(waterReadings)
    .where(inArray(waterReadings.meterId, meters.map((meter) => meter.id)))
    .orderBy(asc(waterReadings.version))
  return {
    window,
    meters: held.flatMap(({ account, apartment }) =>
      meters
        .filter((meter) => meter.apartmentId === apartment.id)
        .map((meter) => {
          const current = readings
            .filter((row) => row.meterId === meter.id && row.month === window.month)
            .at(-1)
          return {
            meterId: meter.id,
            accountId: account.id,
            service: meter.service,
            serial: meter.serial,
            previous: shownBefore(meter, readings, window.month),
            current: current ? { value: current.value, status: current.status } : null,
          }
        }),
    ),
  }
}

/** Closed receipts of every account the user has or had. */
export function ownerReceipts(db: Db, userId: string) {
  return db
    .select({
      accountId: accounts.id,
      accountNumber: accounts.number,
      month: receipts.month,
      total: receipts.total,
      closedAt: receipts.closedAt,
    })
    .from(receipts)
    .innerJoin(accounts, eq(accounts.id, receipts.accountId))
    .where(eq(accounts.userId, userId))
    .orderBy(desc(receipts.month), asc(accounts.number))
}

/** Money given to those accounts; one entry per allocation, a reversal being negative. */
export function ownerPayments(db: Db, userId: string) {
  return db
    .select({
      id: paymentAllocations.id,
      accountId: paymentAllocations.accountId,
      paidOn: payments.paidOn,
      amount: paymentAllocations.amount,
      reference: payments.bankReference,
    })
    .from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .innerJoin(accounts, eq(accounts.id, paymentAllocations.accountId))
    .where(eq(accounts.userId, userId))
    .orderBy(desc(payments.paidOn), desc(paymentAllocations.createdAt), asc(paymentAllocations.id))
}
