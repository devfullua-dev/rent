/**
 * Raw statements that only tests need: Drizzle can neither copy a database nor truncate a table.
 */
import { sql } from 'drizzle-orm'
import type { Db } from '../client.ts'

/** A migrated or seeded database is copied per test: far faster than preparing it again. */
export async function createDatabaseFrom(admin: Db, name: string, template: string): Promise<void> {
  await admin.execute(sql`create database ${sql.identifier(name)} template ${sql.identifier(template)}`)
}

export async function createEmptyDatabase(admin: Db, name: string): Promise<void> {
  await admin.execute(sql`create database ${sql.identifier(name)}`)
}

/** Used to prove that the guards refuse it. */
export async function truncateTable(db: Db, table: string): Promise<void> {
  await db.execute(sql`truncate table ${sql.identifier(table)} cascade`)
}

/** Deadlocks the server has seen and broken since the database was created. */
export async function deadlockCount(db: Db): Promise<number> {
  const result = await db.execute(
    sql`select deadlocks from pg_stat_database where datname = current_database()`,
  )
  return Number(result.rows[0]?.deadlocks)
}

/** Changes of counters become visible only after the statistics are flushed. */
export async function flushStatistics(db: Db): Promise<void> {
  await db.execute(sql`select pg_stat_force_next_flush()`)
}

/** How many sessions of this database wait for an advisory lock: a test waits for a rival. */
export async function waitingWriters(db: Db): Promise<number> {
  const result = await db.execute(
    sql`select count(*) as waiting from pg_locks
      where locktype = 'advisory' and not granted
      and database = (select oid from pg_database where datname = current_database())`,
  )
  return Number(result.rows[0]?.waiting)
}
