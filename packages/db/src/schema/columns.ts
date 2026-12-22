import { bigint, customType, date, integer, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/** Kopiykas: whole numbers that stay exact in JavaScript. */
export const money = (name: string) => bigint(name, { mode: 'number' })

/** A local date as `YYYY-MM-DD`. */
export const localDate = (name: string) => date(name, { mode: 'string' })

export const instant = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/** A calendar month `YYYY-MM`, stored as the date of its first day. */
export const month = customType<{ data: string; driverData: string }>({
  dataType: () => 'date',
  toDriver: (value) => `${value}-01`,
  fromDriver: (value) => value.slice(0, 7),
})

export const id = () => uuid('id').primaryKey()

/** The lowest rule engine able to apply a row; newer rules make older copies wait. */
export const requiredEngine = () => integer('required_engine').notNull()

export const validFrom = () => localDate('valid_from').notNull()

export const reason = () => text('reason')
