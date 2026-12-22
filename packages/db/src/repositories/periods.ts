import {
  calculatePeriodReceipts,
  ENGINE_VERSION,
  kyivDate,
  lastDay,
  monthOf,
  monthsBetween,
  requiredEngine,
  type AccountReceipt,
} from '@kvartplata/domain'
import { and, asc, eq, lt, lte } from 'drizzle-orm'
import type { Db, Tx } from '../client.ts'
import { deriveId } from '../ids.ts'
import {
  accounts,
  appliedCorrections,
  draftReceipts,
  periodDrafts,
  periods,
  receiptPayments,
  receipts,
  waterReadings,
} from '../schema/index.ts'
import { lockLedger } from '../sql/locks.ts'
import { causes } from './causes.ts'
import { found, RepositoryError } from './errors.ts'
import { inputRevision, loadPeriod, type Loaded } from './inputs.ts'
import { notify } from './notifications.ts'
import { unallocatedPayments } from './payments.ts'

/**
 * Opens every month up to the current one that does not exist yet; `firstMonth` starts an empty
 * system.
 */
export async function ensurePeriods(db: Db, now: Date, firstMonth?: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [first] = await tx.select().from(periods).orderBy(asc(periods.month)).limit(1)
    const from = first?.month ?? firstMonth
    if (from === undefined) return
    const months = monthsBetween(from, monthOf(kyivDate(now)))
    if (months.length === 0) return
    await tx
      .insert(periods)
      .values(months.map((month) => ({ month, status: 'open' as const })))
      .onConflictDoNothing()
  })
}

async function periodOf(tx: Tx, month: string) {
  const [period] = await tx.select().from(periods).where(eq(periods.month, month)).for('update')
  return found(period, 'period')
}

async function previousOpen(tx: Tx, month: string): Promise<boolean> {
  const open = await tx
    .select()
    .from(periods)
    .where(and(lt(periods.month, month), eq(periods.status, 'open')))
  return open.length > 0
}

/** Links each recalculation to what caused it. */
function withReferences(receipt: AccountReceipt, loaded: Loaded): AccountReceipt {
  const { rows } = loaded
  const apartment = rows.accounts.find((account) => account.id === receipt.accountId)?.apartmentId
  const house = rows.apartments.find((item) => item.id === apartment)?.houseId
  const applied = new Set(rows.applied.map((row) => row.correctionId))
  const open = rows.corrections.filter((row) => !applied.has(row.id))
  return {
    ...receipt,
    lines: receipt.lines.map((line) => {
      if (line.type !== 'recalculation') return line
      // A penalty changes only because money turned out to be dated, or given, differently.
      const references =
        line.subject === 'penalty'
          ? receipt.paymentIds
          : open
              .filter((row) => causes(row, line, { apartment, house }))
              .map((row) => row.id)
      return { ...line, references }
    }),
  }
}

function engineFor({ input }: Loaded): number {
  return requiredEngine(
    [...Object.values(input.tariffs), input.readingRules, input.penaltyRules],
    input.month,
  )
}

/** Calculates an open month and keeps the result as its draft. Repeating it is harmless. */
export async function calculatePeriod(db: Db, month: string, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await lockLedger(tx, 'exclusive')
    const period = await periodOf(tx, month)
    if (period.status !== 'open') throw new RepositoryError('conflict', 'the period is closed')
    if (await previousOpen(tx, month)) {
      throw new RepositoryError('conflict', 'an earlier period is still open', ['previous-open'])
    }
    const loaded = await loadPeriod(tx, month)
    const calculated = calculatePeriodReceipts(loaded.input).receipts.map((receipt) =>
      withReferences(receipt, loaded),
    )
    const draft = {
      engineVersion: ENGINE_VERSION,
      inputRevision: await inputRevision(tx, month),
      calculatedAt: now,
    }
    await tx
      .insert(periodDrafts)
      .values({ month, ...draft })
      .onConflictDoUpdate({ target: periodDrafts.month, set: draft })
    await tx.delete(draftReceipts).where(eq(draftReceipts.month, month))
    if (calculated.length > 0) {
      await tx.insert(draftReceipts).values(calculated.map((receipt) => ({ month, ...receipt })))
    }
  })
}

export type Blocker =
  | 'month-not-over'
  | 'previous-open'
  | 'pending-readings'
  | 'unallocated-payments'
  | 'no-draft'
  | 'draft-outdated'
  | 'engine-outdated'

async function blockersOf(tx: Tx, month: string, now: Date, loaded: Loaded): Promise<Blocker[]> {
  const blockers: Blocker[] = []
  if (kyivDate(now) <= lastDay(month)) blockers.push('month-not-over')
  if (await previousOpen(tx, month)) blockers.push('previous-open')
  const pending = await tx
    .select({ id: waterReadings.id })
    .from(waterReadings)
    .where(and(lte(waterReadings.month, month), eq(waterReadings.status, 'pending')))
  if (pending.length > 0) blockers.push('pending-readings')
  const queue = await unallocatedPayments(tx)
  if (queue.some((payment) => payment.paidOn <= lastDay(month))) {
    blockers.push('unallocated-payments')
  }
  const [draft] = await tx.select().from(periodDrafts).where(eq(periodDrafts.month, month))
  if (!draft) blockers.push('no-draft')
  else {
    if (draft.inputRevision !== (await inputRevision(tx, month))) blockers.push('draft-outdated')
    if (draft.engineVersion < engineFor(loaded)) blockers.push('engine-outdated')
  }
  return blockers
}

/** What keeps an open month from being closed now. */
export async function closingBlockers(db: Db, month: string, now: Date): Promise<Blocker[]> {
  return db.transaction(async (tx) => {
    await lockLedger(tx, 'exclusive')
    await periodOf(tx, month)
    return blockersOf(tx, month, now, await loadPeriod(tx, month))
  })
}

/**
 * Freezes the draft of a month into receipts. Everything is checked in the closing transaction;
 * closing a closed month again changes nothing.
 */
export async function closePeriod(
  db: Db,
  input: { month: string; userId: string; now: Date },
): Promise<void> {
  const { month, userId, now } = input
  await db.transaction(async (tx) => {
    await lockLedger(tx, 'exclusive')
    const period = await periodOf(tx, month)
    if (period.status === 'closed') return
    const loaded = await loadPeriod(tx, month)
    const blockers = await blockersOf(tx, month, now, loaded)
    if (blockers.length > 0) {
      throw new RepositoryError('conflict', 'the period cannot be closed', blockers)
    }
    const drafts = await tx
      .select()
      .from(draftReceipts)
      .where(eq(draftReceipts.month, month))
      .orderBy(asc(draftReceipts.accountId))
    const engineVersion = engineFor(loaded)
    const idOf = (accountId: string): string => deriveId('receipt', month, accountId)
    if (drafts.length > 0) {
      await tx.insert(receipts).values(
        drafts.map(({ accountId, openingDebt, payments, total, lines }) => ({
          id: idOf(accountId),
          month,
          accountId,
          openingDebt,
          payments,
          total,
          lines,
          engineVersion,
          closedAt: now,
        })),
      )
    }
    const shown = drafts.flatMap((draft) =>
      draft.paymentIds.map((allocationId) => ({ allocationId, receiptId: idOf(draft.accountId) })),
    )
    if (shown.length > 0) await tx.insert(receiptPayments).values(shown)
    const applied = new Set(loaded.rows.applied.map((row) => row.correctionId))
    const taken = loaded.rows.corrections.filter((row) => !applied.has(row.id))
    if (taken.length > 0) {
      await tx
        .insert(appliedCorrections)
        .values(taken.map((row) => ({ correctionId: row.id, month })))
    }
    const owners = new Map(
      (await tx.select().from(accounts)).map((account) => [account.id, account.userId]),
    )
    await notify(
      tx,
      drafts.map((draft) => ({
        userId: owners.get(draft.accountId) ?? '',
        kind: 'receipt-ready' as const,
        dedupeKey: `receipt:${month}:${draft.accountId}`,
        data: { month, accountId: draft.accountId },
      })),
      now,
    )
    await tx
      .update(periods)
      .set({ status: 'closed', closedAt: now, closedBy: userId })
      .where(eq(periods.month, month))
  })
}
