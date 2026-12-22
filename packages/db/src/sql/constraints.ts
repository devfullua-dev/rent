/**
 * Expressions of check constraints and partial indexes. Drizzle has no builder for them,
 * so they are the raw SQL of the schema and live here.
 */
import { sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

// A closed set of text values, without the upgrade trouble of a PostgreSQL enum.
export const roleValues = (column: AnyPgColumn): SQL =>
  sql`${column} in ('owner', 'manager', 'accountant')`
export const localeValues = (column: AnyPgColumn): SQL => sql`${column} in ('uk', 'en')`
export const waterService = (column: AnyPgColumn): SQL =>
  sql`${column} in ('water_cold', 'water_hot', 'heat')`
export const readingStatus = (column: AnyPgColumn): SQL =>
  sql`${column} in ('accepted', 'pending', 'rejected')`
export const periodStatus = (column: AnyPgColumn): SQL => sql`${column} in ('open', 'closed')`

// The statement parser finds accounts by exactly four digits.
export const accountNumberShape = (column: AnyPgColumn): SQL => sql`${column} ~ '^[0-9]{4}$'`

// Only one meter of a kind is installed in an apartment at a time.
export const activeMeter = (removedOn: AnyPgColumn): SQL => sql`${removedOn} is null`

export const finalNotBelowInitial = (final: AnyPgColumn, initial: AnyPgColumn): SQL =>
  sql`${final} is null or ${final} >= ${initial}`

export const closedHasTime = (status: AnyPgColumn, closedAt: AnyPgColumn): SQL =>
  sql`(${status} = 'closed') = (${closedAt} is not null)`

export const positive = (column: AnyPgColumn): SQL => sql`${column} > 0`

// Money goes in with a positive row; only a reversal is negative, and it must say why.
export const reversalShape = (amount: AnyPgColumn, reverses: AnyPgColumn, why: AnyPgColumn): SQL =>
  sql`(${reverses} is null and ${amount} > 0) or (${reverses} is not null and ${amount} < 0 and ${why} is not null)`

// The table holds one row.
export const singleRow = (column: AnyPgColumn): SQL => sql`${column} = 1`

export const uploadStatus = (column: AnyPgColumn): SQL =>
  sql`${column} in ('pending', 'processed', 'failed')`

// At most one unfinished job per key: asking twice for the same work queues it once.
export const unfinished = (finishedAt: AnyPgColumn, failedAt: AnyPgColumn): SQL =>
  sql`${finishedAt} is null and ${failedAt} is null`

// A counter raised by the database itself, so that concurrent runs cannot lose a count.
export const plusOne = (column: AnyPgColumn): SQL => sql`${column} + 1`
