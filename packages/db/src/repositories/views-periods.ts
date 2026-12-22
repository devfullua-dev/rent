// Read models of periods and receipts. They take no locks: what spans several statements is
// read in one snapshot.
import { and, asc, eq } from 'drizzle-orm'
import type { Db, Tx } from '../client.ts'
import {
  accounts,
  apartments,
  draftReceipts,
  houses,
  periodDrafts,
  periods,
  receipts,
  users,
} from '../schema/index.ts'
import { isOutdated } from './inputs.ts'
import { latestJob } from './outbox.ts'
import { readBlockers, type Blocker } from './periods.ts'

export const calculationJobKey = (month: string): string => `period:${month}`

const snapshot = <T>(db: Db, read: (tx: Tx) => Promise<T>): Promise<T> =>
  db.transaction(read, { isolationLevel: 'repeatable read', accessMode: 'read only' })

export interface PeriodState {
  month: string
  status: 'open' | 'closed'
  closedAt: Date | null
  draft: { calculatedAt: Date; stale: boolean } | null
  calculation: { status: 'queued' | 'failed'; error: string | null } | null
}

/** A closed month keeps its last draft and job, which no longer say anything. */
async function stateOf(tx: Tx, period: typeof periods.$inferSelect): Promise<PeriodState> {
  const { month, status, closedAt } = period
  const state: PeriodState = { month, status, closedAt, draft: null, calculation: null }
  if (status === 'closed') return state
  const [draft] = await tx.select().from(periodDrafts).where(eq(periodDrafts.month, month))
  if (draft) {
    const stale = await isOutdated(tx, month, draft.inputRevision)
    state.draft = { calculatedAt: draft.calculatedAt, stale }
  }
  const job = await latestJob(tx, calculationJobKey(month))
  if (job?.finishedAt === null) {
    state.calculation =
      job.failedAt === null
        ? { status: 'queued', error: null }
        : { status: 'failed', error: job.error }
  }
  return state
}

export async function periodStatus(db: Db, month: string): Promise<'open' | 'closed' | null> {
  const [period] = await db.select().from(periods).where(eq(periods.month, month))
  return period?.status ?? null
}

export async function periodStates(db: Db): Promise<PeriodState[]> {
  return snapshot(db, async (tx) => {
    const states: PeriodState[] = []
    for (const period of await tx.select().from(periods).orderBy(asc(periods.month))) {
      states.push(await stateOf(tx, period))
    }
    return states
  })
}

/** Who a receipt is addressed to, as it is now: never cached with the frozen figures. */
const holderColumns = {
  accountId: accounts.id,
  accountNumber: accounts.number,
  ownerId: accounts.userId,
  ownerName: users.name,
  address: houses.address,
  apartment: apartments.number,
}

const holders = (db: Db | Tx) =>
  db
    .select(holderColumns)
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .innerJoin(apartments, eq(apartments.id, accounts.apartmentId))
    .innerJoin(houses, eq(houses.id, apartments.houseId))

export type ReceiptHolder = Awaited<ReturnType<typeof holders>>[number]

export async function receiptHolder(db: Db, accountId: string): Promise<ReceiptHolder | null> {
  const [holder] = await holders(db).where(eq(accounts.id, accountId))
  return holder ?? null
}

const figures = (table: typeof receipts | typeof draftReceipts) => ({
  openingDebt: table.openingDebt,
  payments: table.payments,
  total: table.total,
  lines: table.lines,
})

export type ReceiptFigures = Pick<
  typeof receipts.$inferSelect,
  'openingDebt' | 'payments' | 'total' | 'lines'
>

export type FoundReceipt =
  | { closed: true; id: string; closedAt: Date }
  | { closed: false; stale: boolean; figures: ReceiptFigures }

/** The frozen receipt, or the preliminary one of an open month, or `null`. */
export async function findReceipt(
  db: Db,
  accountId: string,
  month: string,
): Promise<FoundReceipt | null> {
  return snapshot(db, async (tx) => {
    const [stored] = await tx
      .select({ id: receipts.id, closedAt: receipts.closedAt })
      .from(receipts)
      .where(and(eq(receipts.month, month), eq(receipts.accountId, accountId)))
    if (stored) return { closed: true, ...stored }
    const [draft] = await tx
      .select({ ...figures(draftReceipts), revision: periodDrafts.inputRevision })
      .from(draftReceipts)
      .innerJoin(periodDrafts, eq(periodDrafts.month, draftReceipts.month))
      .innerJoin(periods, eq(periods.month, draftReceipts.month))
      .where(
        and(
          eq(draftReceipts.month, month),
          eq(draftReceipts.accountId, accountId),
          eq(periods.status, 'open'),
        ),
      )
    if (!draft) return null
    const { revision, ...rest } = draft
    return { closed: false, stale: await isOutdated(tx, month, revision), figures: rest }
  })
}

/** By the id of a receipt that exists: receipts are never changed or removed. */
export async function receiptFigures(db: Db, id: string): Promise<ReceiptFigures> {
  const [row] = await db.select(figures(receipts)).from(receipts).where(eq(receipts.id, id))
  if (!row) throw new Error('a closed receipt has disappeared')
  return row
}

export interface PeriodDetails {
  period: PeriodState
  blockers: Blocker[]
  receipts: (ReceiptHolder & ReceiptFigures & { stale: boolean })[]
}

export async function periodDetails(
  db: Db,
  month: string,
  now: Date,
): Promise<PeriodDetails | null> {
  return snapshot(db, async (tx) => {
    const [period] = await tx.select().from(periods).where(eq(periods.month, month))
    if (!period) return null
    const state = await stateOf(tx, period)
    const open = period.status === 'open'
    const table = open ? draftReceipts : receipts
    const rows = await tx
      .select({ ...holderColumns, ...figures(table) })
      .from(table)
      .innerJoin(accounts, eq(accounts.id, table.accountId))
      .innerJoin(users, eq(users.id, accounts.userId))
      .innerJoin(apartments, eq(apartments.id, accounts.apartmentId))
      .innerJoin(houses, eq(houses.id, apartments.houseId))
      .where(eq(table.month, month))
      .orderBy(asc(accounts.number))
    const stale = state.draft?.stale ?? false
    return {
      period: state,
      blockers: open ? await readBlockers(tx, month, now) : [],
      receipts: rows.map((row) => ({ ...row, stale })),
    }
  })
}
