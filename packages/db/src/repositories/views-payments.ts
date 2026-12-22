import { asc, desc, eq } from 'drizzle-orm'
import type { Db } from '../client.ts'
import {
  accounts,
  apartments,
  houses,
  notifications,
  paymentAllocations,
  payments,
  statements,
  statementUploads,
  users,
} from '../schema/index.ts'
import { unallocatedPayments, type UnallocatedPayment } from './payments.ts'

export interface StatementSummary {
  id: string
  uploadedAt: Date
  status: 'pending' | 'processed' | 'failed'
  rows: number
  added: number | null
  duplicates: number | null
  unrecognised: number | null
  errors: { line: number; reason: string }[]
}

// Never the content: it is the whole file.
const UPLOAD = {
  id: statementUploads.id,
  uploadedAt: statementUploads.uploadedAt,
  status: statementUploads.status,
  rows: statementUploads.rowCount,
  added: statementUploads.added,
  duplicates: statementUploads.duplicates,
  unrecognised: statementUploads.unrecognised,
  errors: statementUploads.errors,
}
const IMPORTED = {
  id: statements.id,
  uploadedAt: statements.uploadedAt,
  rows: statements.rowCount,
}

/** A statement loaded without an upload, as the seed does, was processed; its counts are unknown. */
const withoutUpload = (row: { id: string; uploadedAt: Date; rows: number }): StatementSummary => ({
  ...row,
  status: 'processed',
  added: null,
  duplicates: null,
  unrecognised: null,
  errors: [],
})

export async function statementList(db: Db): Promise<StatementSummary[]> {
  // Imports first: a file committed in between is then listed by its upload, never missed.
  const imported = await db.select(IMPORTED).from(statements)
  const uploads: StatementSummary[] = await db.select(UPLOAD).from(statementUploads)
  const uploaded = new Set(uploads.map((row) => row.id))
  return [...uploads, ...imported.filter((row) => !uploaded.has(row.id)).map(withoutUpload)].sort(
    (a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime() || (a.id < b.id ? -1 : 1),
  )
}

export async function statementById(db: Db, id: string): Promise<StatementSummary | null> {
  const [upload] = await db.select(UPLOAD).from(statementUploads).where(eq(statementUploads.id, id))
  if (upload) return upload
  const [imported] = await db.select(IMPORTED).from(statements).where(eq(statements.id, id))
  return imported ? withoutUpload(imported) : null
}

export interface AllocationTarget {
  id: string
  number: string
  ownerName: string
  address: string
  apartment: number
}

/** The queue of manual distribution with every account money can be given to. */
export async function manualAllocationQueue(
  db: Db,
): Promise<{ payments: UnallocatedPayment[]; accounts: AllocationTarget[] }> {
  return {
    payments: await unallocatedPayments(db),
    accounts: await db
      .select({
        id: accounts.id,
        number: accounts.number,
        ownerName: users.name,
        address: houses.address,
        apartment: apartments.number,
      })
      .from(accounts)
      .innerJoin(users, eq(users.id, accounts.userId))
      .innerJoin(apartments, eq(apartments.id, accounts.apartmentId))
      .innerJoin(houses, eq(houses.id, apartments.houseId))
      .orderBy(asc(accounts.number), asc(accounts.id)),
  }
}

export async function allocationJournal(db: Db) {
  const rows = await db
    .select({
      id: paymentAllocations.id,
      paymentId: paymentAllocations.paymentId,
      bankReference: payments.bankReference,
      paidOn: payments.paidOn,
      accountNumber: accounts.number,
      amount: paymentAllocations.amount,
      reversesId: paymentAllocations.reversesId,
      reason: paymentAllocations.reason,
    })
    .from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .innerJoin(accounts, eq(accounts.id, paymentAllocations.accountId))
    .orderBy(
      desc(paymentAllocations.createdAt),
      asc(payments.bankReference),
      asc(paymentAllocations.id),
    )
  const reversed = new Set(rows.map((row) => row.reversesId))
  return rows.map((row) => ({ ...row, reversed: reversed.has(row.id) }))
}

/** The journal of one user, newest first. */
export async function notificationsOf(db: Db, userId: string) {
  return db
    .select({
      id: notifications.id,
      kind: notifications.kind,
      data: notifications.data,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
}
