import { createHash } from 'node:crypto'
import {
  accountNumber,
  parseStatement,
  samePayment,
  type StatementError,
  type StatementRow,
} from '@kvartplata/domain'
import { asc, eq, inArray, like } from 'drizzle-orm'
import type { Db, Tx } from '../client.ts'
import { deriveId } from '../ids.ts'
import { accounts, paymentAllocations, payments, statements } from '../schema/index.ts'
import { lockLedger } from '../sql/locks.ts'
import { found, RepositoryError } from './errors.ts'
import { notify } from './notifications.ts'

interface Allocation {
  paymentId: string
  accountId: string
  amount: number
  reversesId: string | null
  reason: string | null
  createdBy: string | null
  idempotencyKey: string
}

/** Writes allocations and tells each owner, once per allocation, that money arrived. */
async function allocate(tx: Tx, rows: readonly Allocation[], now: Date): Promise<string[]> {
  if (rows.length === 0) return []
  const values = rows.map((row) => ({
    id: deriveId('allocation', row.idempotencyKey),
    createdAt: now,
    ...row,
  }))
  await tx.insert(paymentAllocations).values(values)
  const owners = await tx
    .select({ id: accounts.id, userId: accounts.userId })
    .from(accounts)
    .where(inArray(accounts.id, values.map((row) => row.accountId)))
  const userOf = new Map(owners.map((owner) => [owner.id, owner.userId]))
  await notify(
    tx,
    values
      .filter((row) => row.amount > 0)
      .map((row) => ({
        userId: userOf.get(row.accountId) ?? '',
        kind: 'payment-received' as const,
        dedupeKey: `payment:${row.id}`,
        data: { accountId: row.accountId, amount: row.amount },
      })),
    now,
  )
  return values.map((row) => row.id)
}

export interface ImportResult {
  statementId: string
  added: number
  /** Allocations made now, each of which told its owner once. */
  allocationIds: string[]
  duplicates: number
  /** New payments whose account a person has to choose. */
  unrecognised: number
}

/** A row already known is skipped; a reference reused for another payment is an error. */
async function insertPayment(
  tx: Tx,
  statementId: string,
  row: StatementRow,
  now: Date,
): Promise<{ id: string; fresh: boolean } | StatementError> {
  const id = deriveId('payment', row.reference)
  const written = await tx
    .insert(payments)
    .values({
      id,
      bankReference: row.reference,
      amount: row.amount,
      paidOn: row.date,
      purpose: row.purpose,
      statementId,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning()
  if (written.length > 0) return { id, fresh: true }
  const [known] = await tx.select().from(payments).where(eq(payments.bankReference, row.reference))
  const earlier = known && {
    date: known.paidOn,
    amount: known.amount,
    account: accountNumber(known.purpose),
  }
  if (earlier && samePayment(earlier, row)) return { id, fresh: false }
  return { line: row.line, reason: 'conflicting-reference' }
}

/**
 * Loads a bank statement. Loading it again, or a file that overlaps it, at the same time or
 * later, adds no payment twice: the bank reference is unique in the database.
 */
export async function importStatement(
  db: Db | Tx,
  input: { text: string; userId: string; now: Date },
): Promise<ImportResult> {
  const { text, userId, now } = input
  const parsed = parseStatement(text)
  if (!parsed.ok) {
    throw new RepositoryError('invalid', 'the statement cannot be read', [], parsed.errors)
  }
  const contentHash = createHash('sha256').update(text).digest('hex')
  const statementId = deriveId('statement', contentHash)
  return db.transaction(async (tx) => {
    await lockLedger(tx, 'shared')
    await tx
      .insert(statements)
      .values({
        id: statementId,
        contentHash,
        uploadedBy: userId,
        uploadedAt: now,
        rowCount: parsed.rows.length,
      })
      .onConflictDoNothing()
    const numbers = new Map(
      (await tx.select().from(accounts)).map((account) => [account.number, account.id]),
    )
    const result: ImportResult = {
      statementId,
      added: 0,
      allocationIds: [],
      duplicates: 0,
      unrecognised: 0,
    }
    const errors: StatementError[] = []
    const allocations: Allocation[] = []
    // One order of references for every file, so overlapping uploads cannot deadlock.
    for (const row of [...parsed.rows].sort((a, b) => (a.reference < b.reference ? -1 : 1))) {
      const saved = await insertPayment(tx, statementId, row, now)
      if ('reason' in saved) {
        errors.push(saved)
        continue
      }
      if (!saved.fresh) {
        result.duplicates += 1
        continue
      }
      result.added += 1
      const accountId = row.account === null ? undefined : numbers.get(row.account)
      if (accountId === undefined) {
        result.unrecognised += 1
        continue
      }
      allocations.push({
        paymentId: saved.id,
        accountId,
        amount: row.amount,
        reversesId: null,
        reason: null,
        createdBy: null,
        idempotencyKey: `auto:${saved.id}`,
      })
    }
    if (errors.length > 0) {
      errors.sort((a, b) => a.line - b.line)
      // Throwing rolls the whole file back.
      throw new RepositoryError('invalid', 'the statement cannot be read', [], errors)
    }
    result.allocationIds = await allocate(tx, allocations, now)
    return result
  })
}

export interface UnallocatedPayment {
  id: string
  bankReference: string
  paidOn: string
  purpose: string
  rest: number
}

/** The queue of manual distribution: money not (or no longer) given to an account. */
export async function unallocatedPayments(db: Db | Tx): Promise<UnallocatedPayment[]> {
  const all = await db.select().from(payments).orderBy(asc(payments.paidOn), asc(payments.bankReference))
  const used = new Map<string, number>()
  for (const row of await db.select().from(paymentAllocations)) {
    used.set(row.paymentId, (used.get(row.paymentId) ?? 0) + row.amount)
  }
  return all.flatMap(({ id, bankReference, paidOn, purpose, amount }) => {
    const rest = amount - (used.get(id) ?? 0)
    return rest > 0 ? [{ id, bankReference, paidOn, purpose, rest }] : []
  })
}

export interface Split {
  accountId: string
  amount: number
}

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Gives the rest of a payment to one account or splits it between several. */
export async function allocatePayment(
  db: Db,
  input: {
    paymentId: string
    parts: readonly Split[]
    userId: string
    now: Date
    idempotencyKey: string
  },
): Promise<void> {
  const { paymentId, parts, userId, now, idempotencyKey } = input
  if (!KEY.test(idempotencyKey)) throw new RepositoryError('invalid', 'the key must be a UUID')
  const sorted = [...parts].sort((a, b) => (a.accountId < b.accountId ? -1 : 1))
  if (
    sorted.length === 0 ||
    sorted.some((part) => !Number.isSafeInteger(part.amount) || part.amount <= 0) ||
    new Set(sorted.map((part) => part.accountId)).size !== sorted.length
  ) {
    throw new RepositoryError('invalid', 'each account once, with a positive amount')
  }
  await db.transaction(async (tx) => {
    await lockLedger(tx, 'shared')
    const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update')
    const { amount } = found(payment, 'payment')
    const repeated = await tx
      .select()
      .from(paymentAllocations)
      .where(like(paymentAllocations.idempotencyKey, `manual:${idempotencyKey}:%`))
    if (repeated.length > 0) {
      const same =
        repeated.length === sorted.length &&
        sorted.every((part) =>
          repeated.some(
            (row) =>
              row.paymentId === paymentId &&
              row.accountId === part.accountId &&
              row.amount === part.amount,
          ),
        )
      if (!same) throw new RepositoryError('conflict', 'the key was used for another split')
      return
    }
    const rows = await tx
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.paymentId, paymentId))
    const rest = amount - rows.reduce((sum, row) => sum + row.amount, 0)
    const total = sorted.reduce((sum, part) => sum + part.amount, 0)
    if (rest === 0 || total !== rest) {
      throw new RepositoryError('conflict', `the parts must add up to ${String(rest)}`)
    }
    const known = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(inArray(accounts.id, sorted.map((part) => part.accountId)))
    if (known.length !== sorted.length) throw new RepositoryError('not-found', 'account does not exist')
    await allocate(
      tx,
      sorted.map((part) => ({
        paymentId,
        ...part,
        reversesId: null,
        reason: null,
        createdBy: userId,
        idempotencyKey: `manual:${idempotencyKey}:${part.accountId}`,
      })),
      now,
    )
  })
}

/** Undoes a wrong allocation with a new, negative row that names it and says why. */
export async function reverseAllocation(
  db: Db,
  input: { allocationId: string; reason: string; userId: string; now: Date },
): Promise<void> {
  const { allocationId, reason, userId, now } = input
  if (reason.trim() === '') throw new RepositoryError('invalid', 'a reason is required')
  await db.transaction(async (tx) => {
    await lockLedger(tx, 'shared')
    const [row] = await tx
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.id, allocationId))
    const original = found(row, 'allocation')
    if (original.reversesId !== null) {
      throw new RepositoryError('conflict', 'a reversal cannot be reversed')
    }
    // Lock the payment, then look: a concurrent repeat waits here.
    await tx.select().from(payments).where(eq(payments.id, original.paymentId)).for('update')
    const [done] = await tx
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.reversesId, allocationId))
    if (done) return
    await allocate(
      tx,
      [
        {
          paymentId: original.paymentId,
          accountId: original.accountId,
          amount: -original.amount,
          reversesId: allocationId,
          reason,
          createdBy: userId,
          idempotencyKey: `reversal:${allocationId}`,
        },
      ],
      now,
    )
  })
}
