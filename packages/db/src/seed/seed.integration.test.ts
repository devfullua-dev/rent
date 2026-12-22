import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseStatement } from '@kvartplata/domain'
import { getTableName } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import type { Db } from '../client.ts'
import * as schema from '../schema/index.ts'
import { cloneDatabase, type TestDatabase } from '../testing/database.ts'
import { OPEN_MONTH } from './data.ts'
import { seedDatabase } from './seed.ts'

let seeded: TestDatabase
let again: TestDatabase
beforeAll(async () => {
  seeded = await cloneDatabase(inject('postgresUrl'), 'seeded')
  again = await cloneDatabase(inject('postgresUrl'), 'migrated')
  await seedDatabase(again.db)
})
afterAll(async () => {
  await seeded.close()
  await again.close()
})

/** Every row of every table, in an order of its own. */
async function dump(db: Db): Promise<Record<string, string[]>> {
  const result: Record<string, string[]> = {}
  for (const table of Object.values(schema) as PgTable[]) {
    const rows = await db.select().from(table)
    result[getTableName(table)] = rows.map((row) => JSON.stringify(row)).sort()
  }
  return result
}

describe('seed', () => {
  it('writes the same rows on every run, and nothing on a repeat', async () => {
    const expected = await dump(seeded.db)
    await expect(dump(again.db)).resolves.toEqual(expected)
    await seedDatabase(seeded.db)
    await expect(dump(seeded.db)).resolves.toEqual(expected)
  })

  it('holds what the assignment asks for', async () => {
    const { db } = seeded
    const apartments = await db.select().from(schema.apartments)
    expect(apartments).toHaveLength(80)
    expect(await db.select().from(schema.houses)).toHaveLength(2)
    expect(new Set(apartments.map((a) => `${a.houseId}/${String(a.entrance)}`)).size).toBe(4)

    const accounts = await db.select().from(schema.accounts)
    const changes = accounts.filter((account) => account.validFrom !== '2025-01-01')
    expect(changes.map((account) => account.validFrom.slice(8) !== '01')).toEqual([true, true, true])

    const replaced = (await db.select().from(schema.waterMeters)).filter((m) => m.removedOn !== null)
    expect(replaced).toHaveLength(1)

    const periods = await db.select().from(schema.periods)
    expect(periods.filter((period) => period.status === 'closed')).toHaveLength(12)
    expect(periods.filter((period) => period.status === 'open').map((p) => p.month)).toEqual([
      OPEN_MONTH,
    ])

    const readings = await db.select().from(schema.waterReadings)
    expect(readings.length).toBeGreaterThan(2800)
    expect(readings.filter((reading) => reading.status === 'pending')).toHaveLength(1)
    const payments = await db.select().from(schema.payments)
    expect(payments.length).toBeGreaterThan(850)
    expect(payments.length).toBeLessThan(1000)

    const lines = (await db.select().from(schema.receipts)).flatMap((receipt) => receipt.lines)
    expect(lines.some((line) => line.type === 'penalty')).toBe(true)
    expect(lines.some((line) => line.type === 'charge' && line.estimated)).toBe(true)
    expect(lines.some((line) => line.type === 'charge' && line.kind === 'true-up')).toBe(true)
  })

  it('ships a sample statement the parser accepts', () => {
    const text = readFileSync(join(import.meta.dirname, 'statement-sample.csv'), 'utf8')
    const parsed = parseStatement(text)
    expect(parsed.ok && parsed.rows.map((row) => row.account)).toEqual(['0001', '0002', '0003', null])
  })
})
