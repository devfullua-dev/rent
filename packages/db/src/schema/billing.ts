import { check, integer, jsonb, pgTable, primaryKey, text, unique, uuid } from 'drizzle-orm/pg-core'
import type { ReceiptLine } from '@kvartplata/domain'
import { closedHasTime, periodStatus } from '../sql/constraints.ts'
import { id, instant, money, month, reason } from './columns.ts'
import { accounts, apartments, houses, users } from './people.ts'
import { paymentAllocations } from './payments.ts'

export const periods = pgTable(
  'periods',
  {
    month: month('month').primaryKey(),
    status: text('status', { enum: ['open', 'closed'] }).notNull(),
    closedAt: instant('closed_at'),
    closedBy: uuid('closed_by').references(() => users.id),
  },
  (table) => [
    check('periods_status', periodStatus(table.status)),
    check('periods_closed_at', closedHasTime(table.status, table.closedAt)),
  ],
)

/** The last calculation of an open period, with what it was made from. */
export const periodDrafts = pgTable('period_drafts', {
  month: month('month')
    .primaryKey()
    .references(() => periods.month),
  engineVersion: integer('engine_version').notNull(),
  inputRevision: integer('input_revision').notNull(),
  calculatedAt: instant('calculated_at').notNull(),
})

const receiptColumns = () => ({
  month: month('month')
    .notNull()
    .references(() => periods.month),
  accountId: uuid('account_id')
    .notNull()
    .references(() => accounts.id),
  openingDebt: money('opening_debt').notNull(),
  payments: money('payments').notNull(),
  total: money('total').notNull(),
  lines: jsonb('lines').$type<ReceiptLine[]>().notNull(),
})

export const draftReceipts = pgTable(
  'draft_receipts',
  {
    ...receiptColumns(),
    paymentIds: jsonb('payment_ids').$type<string[]>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.month, table.accountId] })],
)

/** The frozen receipt of a closed period. */
export const receipts = pgTable(
  'receipts',
  {
    id: id(),
    ...receiptColumns(),
    engineVersion: integer('engine_version').notNull(),
    closedAt: instant('closed_at').notNull(),
  },
  (table) => [unique('receipts_one_per_account').on(table.month, table.accountId)],
)

/** Which receipt showed a payment first, so that it is shown once. */
export const receiptPayments = pgTable('receipt_payments', {
  allocationId: uuid('allocation_id')
    .primaryKey()
    .references(() => paymentAllocations.id),
  receiptId: uuid('receipt_id')
    .notNull()
    .references(() => receipts.id),
})

/**
 * Heat of a house bill that the last calculation could not share out, for the manager. A result
 * of calculating, not an input: it makes no draft stale.
 */
export const heatShortfalls = pgTable(
  'heat_shortfalls',
  {
    month: month('month')
      .notNull()
      .references(() => periods.month),
    houseId: uuid('house_id')
      .notNull()
      .references(() => houses.id),
    amount: money('amount').notNull(),
  },
  (table) => [primaryKey({ columns: [table.month, table.houseId] })],
)

/** Why something that may already be billed was changed. */
export const corrections = pgTable('corrections', {
  id: id(),
  kind: text('kind').notNull(),
  houseId: uuid('house_id')
    .notNull()
    .references(() => houses.id),
  apartmentId: uuid('apartment_id').references(() => apartments.id),
  reason: reason().notNull(),
  details: jsonb('details').notNull(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: instant('created_at').notNull(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
})

/** The first closed period whose receipts took a correction into account. */
export const appliedCorrections = pgTable('applied_corrections', {
  correctionId: uuid('correction_id')
    .primaryKey()
    .references(() => corrections.id),
  month: month('month')
    .notNull()
    .references(() => periods.month),
})
