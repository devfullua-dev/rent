import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { openDatabase } from '../client.ts'
import { migrateDatabase } from '../migrate.ts'
import { cloneDatabase, type TestDatabase } from '../testing/database.ts'
import { createClock } from './clock.ts'

let database: TestDatabase
beforeAll(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'migrated')
})
afterAll(() => database.close())

const HOUR = 3_600_000

describe('clock', () => {
  it('cannot be shifted unless switched on', async () => {
    await expect(createClock(database.db).setOffset(HOUR)).rejects.toThrow('switched off')
  })

  it('shows one shifted time to every copy', async () => {
    const real = createClock(database.db)
    const writer = createClock(database.db, { offsetEnabled: true })
    const reader = createClock(database.db, { offsetEnabled: true })
    const before = (await reader.now()).getTime() - (await real.now()).getTime()
    expect(Math.abs(before)).toBeLessThan(HOUR)
    await writer.setOffset(48 * HOUR)
    await writer.setOffset(24 * HOUR)
    const shifted = (await reader.now()).getTime() - (await real.now()).getTime()
    expect(Math.abs(shifted - 24 * HOUR)).toBeLessThan(HOUR)
    await expect(writer.setOffset(1.5)).rejects.toThrow(RangeError)
  })

  it('migrates copies that start together', async () => {
    await Promise.all([migrateDatabase(database.url), migrateDatabase(database.url)])
    const other = openDatabase(database.url, () => undefined)
    await expect(createClock(other.db).now()).resolves.toBeInstanceOf(Date)
    await other.close()
  })
})
