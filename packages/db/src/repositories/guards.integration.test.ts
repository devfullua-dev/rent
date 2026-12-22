import { kyivInstant } from '@kvartplata/domain'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import * as schema from '../schema/index.ts'
import { truncateTable } from '../sql/testing.ts'
import { cloneDatabase, type TestDatabase } from '../testing/database.ts'
import {
  accountOf,
  ACCOUNTANT,
  apartmentOf,
  close,
  createWorld,
  id,
  read,
  statement,
} from '../testing/world.ts'
import { importStatement } from './payments.ts'

// Every guard is tried directly on the tables, past the repositories.
let database: TestDatabase
const now = kyivInstant('2027-02-01', 12)

beforeAll(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'migrated')
  const { db } = database
  await createWorld(db)
  await importStatement(db, {
    text: statement(['10.01.2027', '100', 'R-1', 'ЛС 0001']),
    userId: ACCOUNTANT,
    now,
  })
  await read(db, '2027-01', { one: 1000, two: 2000 })
  await close(db, '2027-01')
})
afterAll(() => database.close())

/** The constraint or trigger that refused the statement. */
async function refusedBy(work: PromiseLike<unknown>): Promise<string> {
  try {
    await work
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string } }).cause
    return cause?.constraint ?? (error as { constraint?: string }).constraint ?? String(error)
  }
  return 'accepted'
}

const payment = () => ({
  id: id('second'),
  bankReference: 'R-1',
  amount: 5,
  paidOn: '2027-01-11',
  purpose: 'p',
  statementId: '',
  createdAt: now,
})

describe('the database refuses', () => {
  it('two payments with one bank reference', async () => {
    const [known] = await database.db.select().from(schema.statements)
    const row = { ...payment(), statementId: known?.id ?? '' }
    await expect(refusedBy(database.db.insert(schema.payments).values(row))).resolves.toBe(
      'payments_bank_reference',
    )
  })

  it('two owners of one apartment for one day', async () => {
    const second = {
      id: id('rival'),
      number: '0099',
      apartmentId: apartmentOf('one'),
      userId: id('newcomer'),
      validFrom: '2025-01-01',
    }
    await expect(refusedBy(database.db.insert(schema.accounts).values(second))).resolves.toBe(
      'accounts_one_owner_per_day',
    )
  })

  it.each([
    ['payments', 'payments_append_only', schema.payments, { amount: 1 }],
    ['payment_allocations', 'payment_allocations_append_only', schema.paymentAllocations, { amount: 1 }],
    ['receipts', 'receipts_frozen', schema.receipts, { total: 1 }],
    ['receipt_payments', 'receipt_payments_frozen', schema.receiptPayments, { receiptId: id('x') }],
  ] as const)('to update or delete %s', async (_name, trigger, table, change) => {
    const { db } = database
    await expect(refusedBy(db.update(table).set(change))).resolves.toBe(trigger)
    await expect(refusedBy(db.delete(table))).resolves.toBe(trigger)
  })

  it.each([
    ['payments', /_no_truncate$/],
    ['payment_allocations', /_no_truncate$/],
    ['receipts', /_no_truncate$/],
    ['receipt_payments', /^receipt_payments_no_truncate$/],
    ['periods', /_no_truncate$/],
    ['accounts', /_no_truncate$/],
  ])('to truncate %s', async (table, trigger) => {
    await expect(refusedBy(truncateTable(database.db, table))).resolves.toMatch(trigger)
  })

  it('a new receipt for a closed period', async () => {
    const row = {
      id: id('late'),
      month: '2027-01',
      accountId: accountOf('0002'),
      openingDebt: 0,
      payments: 0,
      total: 0,
      lines: [],
      engineVersion: 1,
      closedAt: now,
    }
    await expect(refusedBy(database.db.insert(schema.receipts).values(row))).resolves.toBe(
      'receipts_open_period',
    )
  })

  it('to add a payment to a closed receipt', async () => {
    const { db } = database
    const [receipt] = await db.select().from(schema.receipts)
    await importStatement(db, {
      text: statement(['11.01.2027', '5', 'R-2', 'ЛС 0001']),
      userId: ACCOUNTANT,
      now,
    })
    const allocations = await db.select().from(schema.paymentAllocations)
    const shown = new Set((await db.select().from(schema.receiptPayments)).map((r) => r.allocationId))
    const fresh = allocations.find((row) => !shown.has(row.id))
    const row = { allocationId: fresh?.id ?? '', receiptId: receipt?.id ?? '' }
    await expect(refusedBy(db.insert(schema.receiptPayments).values(row))).resolves.toBe(
      'receipt_payments_open_period',
    )
  })

  it('to reopen or remove a closed period', async () => {
    const { db } = database
    const january = eq(schema.periods.month, '2027-01')
    const reopen = db.update(schema.periods).set({ status: 'open', closedAt: null }).where(january)
    await expect(refusedBy(reopen)).resolves.toBe('periods_stay_closed')
    await expect(refusedBy(db.delete(schema.periods).where(january))).resolves.toBe(
      'periods_stay_closed',
    )
  })

  it('allocations above the payment and reversals that do not mirror one', async () => {
    const { db } = database
    const [first] = await db.select().from(schema.paymentAllocations)
    if (!first) throw new Error('no allocation')
    const row = {
      ...first,
      id: id('extra'),
      idempotencyKey: 'extra',
      amount: 1,
    }
    await expect(refusedBy(db.insert(schema.paymentAllocations).values(row))).resolves.toBe(
      'payment_allocations_within_payment',
    )
    const reversal = { ...row, amount: -1, reversesId: first.id, reason: 'r' }
    await expect(refusedBy(db.insert(schema.paymentAllocations).values(reversal))).resolves.toBe(
      'payment_allocations_mirror',
    )
    const silent = { ...row, amount: -first.amount, reversesId: first.id, reason: null }
    await expect(refusedBy(db.insert(schema.paymentAllocations).values(silent))).resolves.toBe(
      'payment_allocations_shape',
    )
  })
})
