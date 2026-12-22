import { check, integer, pgTable, text, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core'
import { positive, reversalShape } from '../sql/constraints.ts'
import { id, instant, localDate, money, reason } from './columns.ts'
import { accounts, users } from './people.ts'

export const statements = pgTable('statements', {
  id: id(),
  contentHash: text('content_hash').notNull().unique(),
  uploadedBy: uuid('uploaded_by')
    .notNull()
    .references(() => users.id),
  uploadedAt: instant('uploaded_at').notNull(),
  rowCount: integer('row_count').notNull(),
})

/** Append-only journal of money received. */
export const payments = pgTable(
  'payments',
  {
    id: id(),
    bankReference: text('bank_reference').notNull().unique('payments_bank_reference'),
    amount: money('amount').notNull(),
    paidOn: localDate('paid_on').notNull(),
    purpose: text('purpose').notNull(),
    statementId: uuid('statement_id')
      .notNull()
      .references(() => statements.id),
    createdAt: instant('created_at').notNull(),
  },
  (table) => [check('payments_amount', positive(table.amount))],
)

/** Append-only: which account a payment went to; a mistake is undone by a new, negative row. */
export const paymentAllocations = pgTable(
  'payment_allocations',
  {
    id: id(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    amount: money('amount').notNull(),
    reversesId: uuid('reverses_id')
      .unique('payment_allocations_reversed_once')
      .references((): AnyPgColumn => paymentAllocations.id),
    reason: reason(),
    /** `null` when the account was recognised in the statement. */
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: instant('created_at').notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
  },
  (table) => [
    check('payment_allocations_shape', reversalShape(table.amount, table.reversesId, table.reason)),
  ],
)
