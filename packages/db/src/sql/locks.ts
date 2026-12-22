/**
 * Advisory locks. Drizzle has no builder for them; they give every writer one global order:
 * the ledger lock first, then a single key, then rows.
 */
import { sql } from 'drizzle-orm'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

type Executor = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'execute'>

/**
 * Writers of anything a receipt is made from share this lock; calculating and closing take it
 * alone, so what they check is still true when they commit.
 */
export async function lockLedger(tx: Executor, mode: 'shared' | 'exclusive'): Promise<void> {
  await tx.execute(
    mode === 'shared'
      ? sql`select pg_advisory_xact_lock_shared(hashtextextended('kvartplata.ledger', 0))`
      : sql`select pg_advisory_xact_lock(hashtextextended('kvartplata.ledger', 0))`,
  )
}

/** Serialises writers of the same thing, for example the meters of one apartment. */
export async function lockKey(tx: Executor, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
}

/** The same for many things at once, always taken in the order of their hashes. */
export async function lockKeys(tx: Executor, keys: readonly string[]): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hash) from (
      select distinct hashtextextended(key, 0) as hash
      from unnest(${sql.param(keys)}::text[]) as key order by hash
    ) as ordered`,
  )
}

export async function lockMigrations(db: Executor): Promise<void> {
  await db.execute(sql`select pg_advisory_lock(hashtextextended('kvartplata.migrate', 0))`)
}
