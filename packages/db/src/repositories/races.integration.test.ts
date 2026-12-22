import { kyivInstant } from '@kvartplata/domain'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest'
import type { Tx } from '../client.ts'
import { accounts, corrections } from '../schema/index.ts'
import { lockKey } from '../sql/locks.ts'
import { waitingWriters } from '../sql/testing.ts'
import { cloneDatabase, type TestDatabase } from '../testing/database.ts'
import {
  accountOf,
  apartmentOf,
  createWorld,
  id,
  MANAGER,
  meterOf,
} from '../testing/world.ts'
import { changeOwner, moveOwnership } from './corrections.ts'
import { submitWaterReadings } from './readings.ts'

let database: TestDatabase
beforeEach(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'migrated')
  await createWorld(database.db)
})
afterEach(async () => {
  await database.close()
})

const now = kyivInstant('2027-01-22', 12)
const why = (key: string) => ({ reason: 'r', userId: MANAGER, now, idempotencyKey: key })

const newOwner = () =>
  changeOwner(database.db, {
    ...why('owner'),
    apartmentId: apartmentOf('one'),
    ownerId: id('newcomer'),
    accountNumber: '0101',
    validFrom: '2027-01-10',
  })

/** Changes the apartment first, lets `rival` queue up behind the lock, then commits. */
async function overtake<T>(change: (tx: Tx) => Promise<unknown>, rival: () => Promise<T>) {
  let result: Promise<PromiseSettledResult<Awaited<T>>[]> | undefined
  await database.db.transaction(async (tx) => {
    await lockKey(tx, `meters:${apartmentOf('one')}`)
    await change(tx)
    result = Promise.allSettled([rival()])
    await vi.waitFor(async () => {
      expect(await waitingWriters(database.db)).toBeGreaterThan(0)
    })
  })
  const [settled] = (await result) ?? []
  return settled
}

describe('a change of owner that happens meanwhile', () => {
  it('stops a reading of the former owner', async () => {
    const outcome = await overtake(
      (tx) =>
        tx.insert(accounts).values({
          id: accountOf('0101'),
          number: '0101',
          apartmentId: apartmentOf('one'),
          userId: id('newcomer'),
          validFrom: '2027-01-10',
        }),
      () =>
        submitWaterReadings(
          database.db,
          [{ meterId: meterOf('one'), value: 1000, userId: id('0001'), idempotencyKey: 'k' }],
          now,
          { holderOnly: true },
        ),
    )
    expect(outcome).toMatchObject({ status: 'rejected', reason: { code: 'forbidden' } })
  })

  it('is what a later move of the date records as the previous one', async () => {
    await newOwner()
    const account = accountOf('0101')
    const outcome = await overtake(
      (tx) => tx.update(accounts).set({ validFrom: '2027-01-12' }).where(eq(accounts.id, account)),
      () => moveOwnership(database.db, { ...why('move'), accountId: account, validFrom: '2027-01-15' }),
    )
    expect(outcome?.status).toBe('fulfilled')
    const rows = await database.db.select().from(corrections)
    expect(rows.find((row) => row.kind === 'owner-date')?.details).toMatchObject({
      previousFrom: '2027-01-12',
    })
  })
})
