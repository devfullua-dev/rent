import { check, integer, pgTable, primaryKey, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { activeMeter, finalNotBelowInitial, readingStatus, waterService } from '../sql/constraints.ts'
import { id, instant, localDate, month } from './columns.ts'
import { apartments, houses, users } from './people.ts'

/** Water and individual heat meters; values are thousandths of m³ or of Gcal. */
export const waterMeters = pgTable(
  'water_meters',
  {
    id: id(),
    apartmentId: uuid('apartment_id')
      .notNull()
      .references(() => apartments.id),
    service: text('service', { enum: ['water_cold', 'water_hot', 'heat'] }).notNull(),
    serial: text('serial').notNull().unique(),
    installedOn: localDate('installed_on').notNull(),
    initialValue: integer('initial_value').notNull(),
    finalValue: integer('final_value'),
    removedOn: localDate('removed_on'),
  },
  (table) => [
    uniqueIndex('water_meters_one_active')
      .on(table.apartmentId, table.service)
      .where(activeMeter(table.removedOn)),
    check('water_meters_service', waterService(table.service)),
    check('water_meters_final', finalNotBelowInitial(table.finalValue, table.initialValue)),
  ],
)

/** Every submission is kept; the newest one of a month that was not rejected counts. */
export const waterReadings = pgTable(
  'water_readings',
  {
    id: id(),
    meterId: uuid('meter_id')
      .notNull()
      .references(() => waterMeters.id),
    month: month('month').notNull(),
    version: integer('version').notNull(),
    value: integer('value').notNull(),
    status: text('status', { enum: ['accepted', 'pending', 'rejected'] }).notNull(),
    submittedBy: uuid('submitted_by')
      .notNull()
      .references(() => users.id),
    submittedAt: instant('submitted_at').notNull(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: instant('decided_at'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
  },
  (table) => [
    unique('water_readings_version').on(table.meterId, table.month, table.version),
    check('water_readings_status', readingStatus(table.status)),
  ],
)

/** The house heat meter: thousandths of Gcal consumed in a month. */
export const heatReadings = pgTable(
  'heat_readings',
  {
    houseId: uuid('house_id')
      .notNull()
      .references(() => houses.id),
    month: month('month').notNull(),
    consumption: integer('consumption').notNull(),
  },
  (table) => [primaryKey({ columns: [table.houseId, table.month] })],
)
