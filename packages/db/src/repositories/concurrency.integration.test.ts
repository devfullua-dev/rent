import { kyivInstant } from '@kvartplata/domain'
import * as fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, inject, it } from 'vitest'
import { openDatabase, type Database } from '../client.ts'
import * as schema from '../schema/index.ts'
import { deadlockCount, flushStatistics } from '../sql/testing.ts'
import { cloneDatabase, type TestDatabase } from '../testing/database.ts'
import {
  accountOf,
  ACCOUNTANT,
  createWorld,
  id,
  MANAGER,
  meterOf,
  read,
  statement,
} from '../testing/world.ts'
import { correctReading } from './corrections.ts'
import { RepositoryError } from './errors.ts'
import { allocatePayment, importStatement, reverseAllocation } from './payments.ts'
import { calculatePeriod, closePeriod } from './periods.ts'
import { submitWaterReadings } from './readings.ts'

// Two pools stand for two copies of the application.
let first: TestDatabase
let second: Database
beforeEach(async () => {
  first = await cloneDatabase(inject('postgresUrl'), 'migrated')
  second = openDatabase(first.url, () => undefined)
  await createWorld(first.db)
})
afterEach(async () => {
  await second.close()
  await first.close()
})

const now = kyivInstant('2027-01-30', 12)
type Row = [string, string, string, string]
const rows: Row[] = Array.from({ length: 40 }, (_, index) => [
  '10.01.2027',
  String(index + 1),
  `REF-${String(index).padStart(2, '0')}`,
  index % 10 === 9 ? 'без номера' : `ЛС 000${String((index % 2) + 1)}`,
])
const load = (database: Database, selected: Row[]) =>
  importStatement(database.db, { text: statement(...selected), userId: ACCOUNTANT, now })

async function expectNoDeadlocks(): Promise<void> {
  await flushStatistics(first.db)
  await flushStatistics(second.db)
  await expect(deadlockCount(first.db)).resolves.toBe(0)
}

const totals = async (database: Database) => ({
  payments: (await database.db.select().from(schema.payments)).length,
  allocations: (await database.db.select().from(schema.paymentAllocations)).length,
  notifications: (await database.db.select().from(schema.notifications)).length,
})

describe('parallel requests', () => {
  it('load the same statement once', async () => {
    const results = await Promise.all([load(first, rows), load(second, rows)])
    expect(results.map((result) => result.added).sort()).toEqual([0, 40])
    await expect(totals(first)).resolves.toEqual({
      payments: 40,
      allocations: 36,
      notifications: 36,
    })
    await expectNoDeadlocks()
  })

  it('load overlapping files in opposite orders without a deadlock', async () => {
    const left = rows.slice(0, 30)
    const right = rows.slice(10).reverse()
    await Promise.all([load(first, left), load(second, right), load(first, right), load(second, left)])
    await expect(totals(first)).resolves.toEqual({
      payments: 40,
      allocations: 36,
      notifications: 36,
    })
    await expectNoDeadlocks()
  })

  it('give a queued payment to one account and undo it once', async () => {
    await load(first, [['10.01.2027', '10', 'Q', 'x']])
    const [queued] = await first.db.select().from(schema.payments)
    const split = (key: string, account: string) => ({
      paymentId: queued?.id ?? '',
      parts: [{ accountId: accountOf(account), amount: 1000 }],
      userId: ACCOUNTANT,
      now,
      idempotencyKey: id(key),
    })
    const attempts = await Promise.allSettled([
      allocatePayment(first.db, split('a', '0001')),
      allocatePayment(second.db, split('b', '0002')),
    ])
    expect(attempts.map((attempt) => attempt.status).sort()).toEqual(['fulfilled', 'rejected'])
    for (const attempt of attempts) {
      if (attempt.status === 'rejected') expect(attempt.reason).toBeInstanceOf(RepositoryError)
    }
    const [allocation] = await first.db.select().from(schema.paymentAllocations)
    const undo = { allocationId: allocation?.id ?? '', reason: 'r', userId: ACCOUNTANT, now }
    await Promise.all([reverseAllocation(first.db, undo), reverseAllocation(second.db, undo)])
    expect(await first.db.select().from(schema.paymentAllocations)).toHaveLength(2)
    await expectNoDeadlocks()
  })

  it('take one reading per key and close a period once, while payments arrive', async () => {
    const reading = {
      meterId: meterOf('one'),
      value: 500,
      userId: MANAGER,
      idempotencyKey: 'same',
    }
    const other = { ...reading, meterId: meterOf('two'), idempotencyKey: 'other' }
    const day = kyivInstant('2027-01-21', 9)
    await Promise.all([
      submitWaterReadings(first.db, [reading, other], day),
      submitWaterReadings(second.db, [other, reading], day),
    ])
    expect(await first.db.select().from(schema.waterReadings)).toHaveLength(2)
    await read(first.db, '2027-01', { one: 600, two: 600 })

    const after = kyivInstant('2027-02-01', 10)
    await calculatePeriod(first.db, '2027-01', after)
    const request = { month: '2027-01', userId: ACCOUNTANT, now: after }
    const correction = {
      meterId: meterOf('one'),
      month: '2027-01',
      value: 650,
      reason: 'r',
      userId: MANAGER,
      now: after,
      idempotencyKey: 'late',
    }
    const results = await Promise.allSettled([
      closePeriod(first.db, request),
      closePeriod(second.db, request),
      calculatePeriod(second.db, '2027-01', after),
      correctReading(second.db, correction),
      correctReading(first.db, correction),
      load(second, rows.map(([, amount, reference, purpose]): Row => ['05.02.2027', amount, reference, purpose])),
    ])
    expect(await first.db.select().from(schema.corrections)).toHaveLength(1)
    // Whatever the order, the period is closed at most once and never with stale data.
    const receipts = await first.db.select().from(schema.receipts)
    expect([0, 2]).toContain(receipts.length)
    expect(results[5].status).toBe('fulfilled')
    // A deadlock or any other failure would not be a refusal of ours.
    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason).toBeInstanceOf(RepositoryError)
    }
    await expectNoDeadlocks()
  })
})

describe('any order of loading', () => {
  const files: Row[][] = [
    [
      ['15.01.2027', '100', 'A', 'ЛС 0001'],
      ['03.02.2027', '250,50', 'B', 'ЛС 0002'],
    ],
    [
      ['03.02.2027', '250,50', 'B', 'ЛС 0002'],
      ['23.02.2027', '75', 'C', 'ЛС 0001'],
    ],
    [
      ['23.02.2027', '75', 'C', 'ЛС 0001'],
      ['26.02.2027', '10000', 'D', 'ЛС 0001'],
    ],
  ]

  /** Loads the files in this order into a fresh database and closes three months. */
  async function outcome(order: number[]) {
    const database = await cloneDatabase(inject('postgresUrl'), 'migrated')
    const { db } = database
    try {
      await createWorld(db)
      for (const index of order) {
        await load(database, files[index] ?? [])
      }
      for (const [month, value] of [
        ['2027-01', 1000],
        ['2027-02', 2000],
        ['2027-03', 3000],
      ] as const) {
        await read(db, month, { one: value, two: value })
        const next = kyivInstant(`2027-0${String(Number(month.slice(6)) + 1)}-01`, 10)
        await calculatePeriod(db, month, next)
        await closePeriod(db, { month, userId: ACCOUNTANT, now: next })
      }
      const payments = await db.select().from(schema.payments)
      const receipts = await db.select().from(schema.receipts)
      return {
        payments: payments
          .map((row) => [row.bankReference, row.amount, row.paidOn])
          .sort(),
        receipts: receipts
          .map((row) => [row.month, row.accountId, row.openingDebt, row.total, row.lines])
          .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
      }
    } finally {
      await database.close()
    }
  }

  it('gives the same payments and debts', async () => {
    const expected = await outcome([0, 1, 2])
    expect(expected.payments).toHaveLength(4)
    await fc.assert(
      fc.property(
        fc.shuffledSubarray([0, 1, 2, 0, 1], { minLength: 5, maxLength: 5 }),
        async (order) => {
          await expect(outcome(order)).resolves.toEqual(expected)
        },
      ),
      { numRuns: 5 },
    )
  })
})
