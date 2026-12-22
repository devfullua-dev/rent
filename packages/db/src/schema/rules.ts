import { boolean, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
import { localDate, money, requiredEngine, validFrom } from './columns.ts'

/** Kopiykas per unit of a service from a date on. */
export const tariffs = pgTable(
  'tariffs',
  {
    service: text('service').notNull(),
    validFrom: validFrom(),
    price: money('price').notNull(),
    requiredEngine: requiredEngine(),
  },
  (table) => [primaryKey({ columns: [table.service, table.validFrom] })],
)

export const readingRules = pgTable('reading_rules', {
  validFrom: validFrom().primaryKey(),
  windowFromDay: integer('window_from_day').notNull(),
  windowToDay: integer('window_to_day').notNull(),
  anomalyFactor: integer('anomaly_factor').notNull(),
  averageMonths: integer('average_months').notNull(),
  reminderHour: integer('reminder_hour').notNull(),
  requiredEngine: requiredEngine(),
})

export const penaltyRules = pgTable('penalty_rules', {
  validFrom: validFrom().primaryKey(),
  /** Millionths of the overdue debt per day. */
  dailyRate: integer('daily_rate').notNull(),
  overdueDay: integer('overdue_day').notNull(),
  /** The penalty of one period's debt stops at this share of it; `null` for no limit. */
  capPercent: integer('cap_percent'),
  requiredEngine: requiredEngine(),
})

/** How services are billed from a date on. */
export const billingRules = pgTable('billing_rules', {
  validFrom: validFrom().primaryKey(),
  /** Maintenance of a smaller apartment is billed as of this area, hundredths of m². */
  minMaintenanceArea: integer('min_maintenance_area').notNull(),
  /** Whether an apartment with its own heat meter pays by it. */
  individualHeat: boolean('individual_heat').notNull(),
  requiredEngine: requiredEngine(),
})

export const heatingSeasons = pgTable('heating_seasons', {
  startsOn: localDate('starts_on').primaryKey(),
  endsOn: localDate('ends_on').notNull(),
})

/** Kept as data; no rule of the assignment moves a deadline for them. */
export const holidays = pgTable('holidays', {
  date: localDate('date').primaryKey(),
  name: text('name').notNull(),
})
