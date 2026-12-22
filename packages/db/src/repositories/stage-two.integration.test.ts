import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, inject, it } from 'vitest'
import { kyivInstant } from '@kvartplata/domain'
import * as schema from '../schema/index.ts'
import { cloneDatabase, type TestDatabase } from '../testing/database.ts'
import { accountOf, close, createWorld, read, receiptOf } from '../testing/world.ts'
import { calculatePeriod } from './periods.ts'

let database: TestDatabase
beforeEach(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'migrated')
  await createWorld(database.db, '2027-08')
  // The old rate differs from the one of October, so that the change can be seen.
  await database.db
    .update(schema.penaltyRules)
    .set({ dailyRate: 500 })
    .where(eq(schema.penaltyRules.validFrom, '2025-01-01'))
  // Heat is not what is tested here, and a season would need readings of the house meter.
  await database.db.delete(schema.heatingSeasons)
})
afterEach(() => database.close())

/** Reads and closes a month; nothing is consumed and the second flat never pays. */
const pass = async (month: string): Promise<void> => {
  await read(database.db, month, { one: 0, two: 0 })
  await close(database.db, month)
}
const receipt = async (month: string) => {
  const found = await receiptOf(database.db, month, '0002')
  if (!found) throw new Error(`no receipt of ${month}`)
  return found
}
const amounts = async (month: string, type: 'penalty' | 'recalculation') =>
  (await receipt(month)).lines.flatMap((line) => (line.type === type ? [line.amount] : []))
const maintenance = async (month: string) =>
  (await receipt(month)).lines.flatMap((line) =>
    line.type === 'charge' && line.service === 'maintenance' ? [line.amount] : [],
  )

describe('rules of October 2027', () => {
  it('bills 25 m² as 30 m², takes the new rate and leaves closed receipts alone', async () => {
    await pass('2027-08')
    await pass('2027-09')
    const september = await receipt('2027-09')
    await pass('2027-10')
    await pass('2027-11')

    await expect(maintenance('2027-09')).resolves.toEqual([22_500])
    await expect(maintenance('2027-10')).resolves.toEqual([27_000])
    // ten days of September on 255.00 at the old rate
    await expect(amounts('2027-10', 'penalty')).resolves.toEqual([128])
    // October at the new one: 31 days on 255.00 and 11 days on another 255.00
    await expect(amounts('2027-11', 'penalty')).resolves.toEqual([1071])
    await expect(amounts('2027-11', 'recalculation')).resolves.toEqual([])
    await expect(receipt('2027-09')).resolves.toEqual(september)
  })

  it('stops the penalty of each debt at the debt', async () => {
    await database.db.insert(schema.penaltyRules).values({
      validFrom: '2027-10-02',
      dailyRate: 100_000,
      overdueDay: 21,
      capPercent: 100,
      requiredEngine: 2,
    })
    for (const month of ['2027-08', '2027-09', '2027-10', '2027-11']) await pass(month)
    await calculatePeriod(database.db, '2027-12', kyivInstant('2027-12-22', 12))

    // two debts of 255.00 each; the first has already borne 1.28 of September
    await expect(amounts('2027-11', 'penalty')).resolves.toEqual([50_872])
    const [december] = await database.db
      .select()
      .from(schema.draftReceipts)
      .where(
        and(
          eq(schema.draftReceipts.accountId, accountOf('0002')),
          eq(schema.draftReceipts.month, '2027-12'),
        ),
      )
    // Only the debt of October, 300.00, still has room
    expect(
      december?.lines.flatMap((line) => (line.type === 'penalty' ? [line.amount] : [])),
    ).toEqual([30_000])
  })
})
