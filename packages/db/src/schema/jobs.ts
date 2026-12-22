import { check, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { unfinished, uploadStatus } from '../sql/constraints.ts'
import { id, instant } from './columns.ts'
import { users } from './people.ts'

export const sessions = pgTable('sessions', {
  /** SHA-256 of the cookie value: the table alone does not let anyone in. */
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  createdAt: instant('created_at').notNull(),
  expiresAt: instant('expires_at').notNull(),
})

/**
 * Work the API asked for, written in the transaction of the action itself. Redis only carries it
 * to a worker: until `finishedAt` or `failedAt` is set here, it is sent again.
 */
export const outbox = pgTable(
  'outbox',
  {
    id: id(),
    job: text('job').notNull(),
    key: text('key').notNull(),
    payload: jsonb('payload').$type<Record<string, string>>().notNull(),
    createdAt: instant('created_at').notNull(),
    dispatchedAt: instant('dispatched_at'),
    /** Times it was handed to the queue. */
    attempts: integer('attempts').notNull().default(0),
    /** Times a worker ran it and failed unexpectedly. */
    failures: integer('failures').notNull().default(0),
    finishedAt: instant('finished_at'),
    failedAt: instant('failed_at'),
    error: text('error'),
  },
  (table) => [
    uniqueIndex('outbox_one_unfinished')
      .on(table.key)
      .where(unfinished(table.finishedAt, table.failedAt)),
    index('outbox_key').on(table.key, table.createdAt),
  ],
)

/** An uploaded file waiting for a worker, and what came of it. */
export const statementUploads = pgTable(
  'statement_uploads',
  {
    /** The same as the id of the statement it becomes. */
    id: id(),
    content: text('content').notNull(),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => users.id),
    uploadedAt: instant('uploaded_at').notNull(),
    status: text('status', { enum: ['pending', 'processed', 'failed'] }).notNull(),
    rowCount: integer('row_count').notNull(),
    added: integer('added'),
    duplicates: integer('duplicates'),
    unrecognised: integer('unrecognised'),
    errors: jsonb('errors').$type<{ line: number; reason: string }[]>().notNull(),
  },
  (table) => [check('statement_uploads_status', uploadStatus(table.status))],
)
