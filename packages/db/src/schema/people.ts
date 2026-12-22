import { check, integer, pgTable, primaryKey, text, unique, uuid } from 'drizzle-orm/pg-core'
import { accountNumberShape, localeValues, roleValues } from '../sql/constraints.ts'
import { id, localDate, validFrom } from './columns.ts'

export const users = pgTable(
  'users',
  {
    id: id(),
    name: text('name').notNull(),
    role: text('role', { enum: ['owner', 'manager', 'accountant'] }).notNull(),
    locale: text('locale', { enum: ['uk', 'en'] }).notNull(),
  },
  (table) => [
    check('users_role', roleValues(table.role)),
    check('users_locale', localeValues(table.locale)),
  ],
)

export const houses = pgTable('houses', {
  id: id(),
  number: integer('number').notNull().unique(),
  address: text('address').notNull(),
})

export const houseManagers = pgTable(
  'house_managers',
  {
    houseId: uuid('house_id')
      .notNull()
      .references(() => houses.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
  },
  (table) => [primaryKey({ columns: [table.houseId, table.userId] })],
)

export const apartments = pgTable(
  'apartments',
  {
    id: id(),
    houseId: uuid('house_id')
      .notNull()
      .references(() => houses.id),
    number: integer('number').notNull(),
    entrance: integer('entrance').notNull(),
  },
  (table) => [unique('apartments_house_number').on(table.houseId, table.number)],
)

/** Area in hundredths of m² and registered residents, from a date on. */
export const apartmentFacts = pgTable(
  'apartment_facts',
  {
    apartmentId: uuid('apartment_id')
      .notNull()
      .references(() => apartments.id),
    validFrom: validFrom(),
    area: integer('area').notNull(),
    residents: integer('residents').notNull(),
  },
  (table) => [primaryKey({ columns: [table.apartmentId, table.validFrom] })],
)

/**
 * A personal account: an apartment and its owner from a date on, until the next account of the
 * apartment starts. Two owners for one day are therefore impossible to write down.
 */
export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    number: text('number').notNull().unique(),
    apartmentId: uuid('apartment_id')
      .notNull()
      .references(() => apartments.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    validFrom: localDate('valid_from').notNull(),
  },
  (table) => [
    unique('accounts_one_owner_per_day').on(table.apartmentId, table.validFrom),
    check('accounts_number', accountNumberShape(table.number)),
  ],
)
