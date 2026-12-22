import { bigint, bigserial, check, integer, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core'
import { singleRow } from '../sql/constraints.ts'
import { id, instant, month } from './columns.ts'
import { users } from './people.ts'

/** The journal shown on the notifications page; the key makes each one happen once. */
export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    kind: text('kind', { enum: ['reading-reminder', 'receipt-ready', 'payment-received'] }).notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    data: jsonb('data').$type<Record<string, string | number>>().notNull(),
    createdAt: instant('created_at').notNull(),
  },
  (table) => [unique('notifications_once').on(table.dedupeKey)],
)

/**
 * One row per changed input of a receipt, written by triggers. A draft is current while no row
 * was added for its month: every version of the application reads the same number.
 */
export const inputChanges = pgTable('input_changes', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  /** The first month the change can affect; `null` for every month. */
  month: month('month'),
})

/** How far the test clock is ahead; used only when the offset is switched on. */
export const clockOffset = pgTable(
  'clock_offset',
  {
    id: integer('id').primaryKey(),
    offsetMs: bigint('offset_ms', { mode: 'number' }).notNull(),
  },
  (table) => [check('clock_offset_single', singleRow(table.id))],
)
