import { kyivInstant } from '@kvartplata/domain'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, inject, it } from 'vitest'
import { waterMeters } from '../schema/index.ts'
import { cloneDatabase, type TestDatabase } from '../testing/database.ts'
import { apartmentOf, createWorld, HOUSE } from '../testing/world.ts'
import { installHeatMeter, replaceMeter } from './readings.ts'
import { heatByMonth } from './views-house.ts'

let database: TestDatabase
const now = kyivInstant('2027-10-05', 12)
const install = (flat: string, serial: string, initialValue = 0) =>
  installHeatMeter(database.db, {
    apartmentId: apartmentOf(flat),
    serial,
    initialValue,
    now,
  })

beforeEach(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'migrated')
  await createWorld(database.db)
})
afterEach(async () => {
  await database.close()
})

const stored = () => database.db.select().from(waterMeters).where(eq(waterMeters.service, 'heat'))

describe('individual heat meters', () => {
  it('installs once, however often and however concurrently it is asked', async () => {
    const ids = await Promise.all([1, 2, 3, 4].map(() => install('one', 'H-1')))
    expect(new Set(ids).size).toBe(1)
    await expect(stored()).resolves.toMatchObject([{ installedOn: '2027-10-05' }])
    await expect(install('one', 'H-1', 5)).rejects.toMatchObject({ code: 'conflict' })
    await expect(install('two', 'H-1')).rejects.toMatchObject({ code: 'conflict' })
  })

  it('lets one of two concurrent meters of an apartment in', async () => {
    const results = await Promise.allSettled([install('one', 'H-1'), install('one', 'H-2')])
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { code: 'conflict' },
    })
    await expect(stored()).resolves.toHaveLength(1)
  })

  it('returns the same meter to a repeat after it was replaced', async () => {
    const first = await install('one', 'H-1')
    const change = { meterId: first, finalValue: 10, serial: 'H-9', initialValue: 0, now }
    await replaceMeter(database.db, change)
    await expect(install('one', 'H-1')).resolves.toBe(first)
  })

  it('answers no leftover before anything was calculated', async () => {
    const months = await heatByMonth(database.db, HOUSE)
    expect(months.every((month) => month.undistributed === undefined)).toBe(true)
  })
})
