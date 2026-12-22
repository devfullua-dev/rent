import {
  firstDay,
  heatingDays,
  kyivInstant,
  monthsBetween,
  nextMonth,
  STATEMENT_HEADER,
} from '@kvartplata/domain'
import { asc, eq } from 'drizzle-orm'
import type { Db } from '../client.ts'
import { deriveId } from '../ids.ts'
import { changeOwner } from '../repositories/corrections.ts'
import { remindOfReadings } from '../repositories/notifications.ts'
import { allocatePayment, importStatement } from '../repositories/payments.ts'
import { calculatePeriod, closePeriod, ensurePeriods } from '../repositories/periods.ts'
import {
  replaceMeter,
  saveHeatReading,
  submitWaterReadings,
  type Submission,
} from '../repositories/readings.ts'
import * as schema from '../schema/index.ts'
import {
  FIRST_MONTH,
  HEAT_CONSUMPTION,
  HEATING_SEASONS,
  HOLIDAYS,
  HOUSES,
  KNOWN_SINCE,
  METERS_INSTALLED,
  OPEN_MONTH,
  OWNER_CHANGES,
  PENALTY_RULE,
  personName,
  READING_RULE,
  REPLACEMENT,
  SEED_APARTMENTS,
  TARIFFS,
  type SeedApartment,
} from './data.ts'

const userId = (key: string): string => deriveId('user', key)
const houseId = (house: number): string => deriveId('house', house)
const apartmentId = (index: number): string => deriveId('apartment', index)
const accountId = (number: string): string => deriveId('account', number)
export const SEED_ACCOUNTANT = userId('accountant')
export const seedManager = (house: number): string => userId(`manager-${String(house)}`)

const SERVICES = ['water_cold', 'water_hot'] as const
type WaterKind = (typeof SERVICES)[number]
const serialOf = (index: number, service: WaterKind): string =>
  `${service === 'water_cold' ? 'C' : 'H'}-${String(index).padStart(4, '0')}`
const meterId = (serial: string): string => deriveId('meter', serial)

async function seedDirectory(db: Db): Promise<void> {
  const people = [
    { id: SEED_ACCOUNTANT, name: 'Бухгалтер Оксана', role: 'accountant' as const },
    ...HOUSES.map(({ number }) => ({
      id: seedManager(number),
      name: `Керуючий будинку ${String(number)}`,
      role: 'manager' as const,
    })),
    ...SEED_APARTMENTS.map((flat) => ({
      id: userId(flat.account),
      name: personName(flat.index),
      role: 'owner' as const,
    })),
    ...OWNER_CHANGES.map((change, position) => ({
      id: userId(change.account),
      name: personName(100 + position),
      role: 'owner' as const,
    })),
  ]
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.users)
      .values(people.map((person) => ({ ...person, locale: 'uk' as const })))
      .onConflictDoNothing()
    await tx
      .insert(schema.houses)
      .values(HOUSES.map((house) => ({ id: houseId(house.number), ...house })))
      .onConflictDoNothing()
    await tx
      .insert(schema.houseManagers)
      .values(HOUSES.map(({ number }) => ({ houseId: houseId(number), userId: seedManager(number) })))
      .onConflictDoNothing()
    await tx
      .insert(schema.apartments)
      .values(
        SEED_APARTMENTS.map(({ index, house, number, entrance }) => ({
          id: apartmentId(index),
          houseId: houseId(house),
          number,
          entrance,
        })),
      )
      .onConflictDoNothing()
    await tx
      .insert(schema.apartmentFacts)
      .values(
        SEED_APARTMENTS.map(({ index, area, residents }) => ({
          apartmentId: apartmentId(index),
          validFrom: KNOWN_SINCE,
          area,
          residents,
        })),
      )
      .onConflictDoNothing()
    await tx
      .insert(schema.accounts)
      .values(
        SEED_APARTMENTS.map((flat) => ({
          id: accountId(flat.account),
          number: flat.account,
          apartmentId: apartmentId(flat.index),
          userId: userId(flat.account),
          validFrom: KNOWN_SINCE,
        })),
      )
      .onConflictDoNothing()
    await tx
      .insert(schema.waterMeters)
      .values(
        SEED_APARTMENTS.flatMap((flat) =>
          SERVICES.map((service) => ({
            id: meterId(serialOf(flat.index, service)),
            apartmentId: apartmentId(flat.index),
            service,
            serial: serialOf(flat.index, service),
            installedOn: METERS_INSTALLED,
            initialValue: startValue(flat.index, service),
          })),
        ),
      )
      .onConflictDoNothing()
    await tx
      .insert(schema.tariffs)
      .values(TARIFFS.map((tariff) => ({ ...tariff, requiredEngine: 1 })))
      .onConflictDoNothing()
    await tx
      .insert(schema.readingRules)
      .values({ ...READING_RULE, requiredEngine: 1 })
      .onConflictDoNothing()
    await tx
      .insert(schema.penaltyRules)
      .values({ ...PENALTY_RULE, requiredEngine: 1 })
      .onConflictDoNothing()
    await tx.insert(schema.heatingSeasons).values(HEATING_SEASONS).onConflictDoNothing()
    await tx
      .insert(schema.holidays)
      .values(HOLIDAYS.map(([date, name]) => ({ date, name })))
      .onConflictDoNothing()
  })
}

function startValue(index: number, service: WaterKind): number {
  return (service === 'water_cold' ? 50_000 : 30_000) + index * 137
}

/** What a meter shows after `step` months, before any replacement. Always growing. */
function meterValue(index: number, service: WaterKind, step: number): number {
  const base = (service === 'water_cold' ? 3000 : 2000) + ((index * 37) % 900)
  return startValue(index, service) + (step + 1) * base + ((step * index * 11) % 400)
}

interface SeedMonth {
  month: string
  step: number
}

const replacedMeter = serialOf(REPLACEMENT.index, 'water_cold')
const newSerial = `${replacedMeter}-R`
const replacedAt = (step: number): number => meterValue(REPLACEMENT.index, 'water_cold', step - 1) + 900

function submission(
  flat: SeedApartment,
  service: WaterKind,
  { month, step }: SeedMonth,
  round: number,
): Submission {
  const replaced =
    flat.index === REPLACEMENT.index && service === 'water_cold' && month >= REPLACEMENT.month
  const replacementStep = monthsBetween(FIRST_MONTH, REPLACEMENT.month).length - 1
  const shown = meterValue(flat.index, service, step) + round * 40
  const owner = OWNER_CHANGES.find(
    (change) => change.index === flat.index && change.validFrom < firstDay(month),
  )
  return {
    meterId: meterId(replaced ? newSerial : serialOf(flat.index, service)),
    value: replaced ? shown - replacedAt(replacementStep) : shown,
    userId: userId(owner?.account ?? flat.account),
    idempotencyKey: `seed:${serialOf(flat.index, service)}:${month}:${String(round)}`,
  }
}

async function seedReadings(db: Db, current: SeedMonth): Promise<void> {
  const { month, step } = current
  const open = month === OPEN_MONTH
  for (const round of [0, 1]) {
    const batch = SEED_APARTMENTS.flatMap((flat) =>
      SERVICES.flatMap((service, kind) => {
        const serialNumber = flat.index * 2 + kind
        // Some residents forget a month, some correct themselves two days later.
        const forgot = step > 0 && (serialNumber * 7 + step) % 53 === 0
        const notYet = open && serialNumber % 4 === 0
        const single = round === 1 && (serialNumber + step) % 5 < 2
        return forgot || notYet || single ? [] : [submission(flat, service, current, round)]
      }),
    )
    const day = open ? 20 + round : 21 + round * 2
    await submitWaterReadings(db, batch, kyivInstant(`${month}-${String(day)}`, 10))
  }
  if (open) {
    const suspect = SEED_APARTMENTS[6]
    if (suspect) {
      const typo = submission(suspect, 'water_cold', current, 2)
      await submitWaterReadings(
        db,
        [{ ...typo, value: typo.value + 40_000 }],
        kyivInstant(`${month}-22`, 11),
      )
    }
  }
}

/** The bank statement of a month: who paid the previous receipts, and how carelessly. */
async function statementOf(db: Db, { month, step }: SeedMonth, previous: string) {
  const bills = await db
    .select({ number: schema.accounts.number, total: schema.receipts.total })
    .from(schema.receipts)
    .innerJoin(schema.accounts, eq(schema.receipts.accountId, schema.accounts.id))
    .where(eq(schema.receipts.month, previous))
    .orderBy(asc(schema.accounts.number))
  const lastPayment = month === OPEN_MONTH ? 15 : 28
  const unrecognised: { reference: string; account: string; amount: number }[] = []
  const rows = bills.flatMap(({ number, total }) => {
    const behaviour = (Number(number) * 3 + step) % 20
    const day = behaviour === 2 ? 27 : 3 + ((Number(number) + step) % 13)
    if (total <= 0 || behaviour === 0 || day > lastPayment) return []
    const amount = behaviour === 1 ? Math.ceil(total / 2) : behaviour === 3 ? total + 10_000 : total
    const reference = `SEED-${month}-${number}`
    const lost = (Number(number) + step * 5) % 37 === 0
    if (lost) unrecognised.push({ reference, account: number, amount })
    const purpose = lost ? `оплата за квартиру (${previous})` : `Квартплата ЛС ${number}`
    const money = `${String(Math.floor(amount / 100))},${String(amount % 100).padStart(2, '0')}`
    return [`${String(day).padStart(2, '0')}.${month.slice(5)}.${month.slice(0, 4)};${money};${reference};${purpose}`]
  })
  return { text: [STATEMENT_HEADER, ...rows].join('\n'), unrecognised }
}

async function seedPayments(db: Db, current: SeedMonth, previous: string): Promise<void> {
  const { month } = current
  const open = month === OPEN_MONTH
  const { text, unrecognised } = await statementOf(db, current, previous)
  const uploadedAt = kyivInstant(`${month}-${open ? '16' : '28'}`, 12)
  await importStatement(db, { text, userId: SEED_ACCOUNTANT, now: uploadedAt })
  // The open month keeps its unrecognised payments in the queue.
  if (open) return
  for (const { reference, account, amount } of unrecognised) {
    await allocatePayment(db, {
      paymentId: deriveId('payment', reference),
      parts: [{ accountId: accountId(account), amount }],
      userId: SEED_ACCOUNTANT,
      now: uploadedAt,
      idempotencyKey: deriveId('seed-allocation', reference),
    })
  }
}

async function seedEvents(db: Db, { month, step }: SeedMonth): Promise<void> {
  for (const change of OWNER_CHANGES) {
    if (change.validFrom.startsWith(month)) {
      await changeOwner(db, {
        apartmentId: apartmentId(change.index),
        ownerId: userId(change.account),
        accountNumber: change.account,
        validFrom: change.validFrom,
        reason: 'Зміна власника',
        userId: seedManager(change.index > 40 ? 2 : 1),
        now: kyivInstant(change.validFrom, 9),
        idempotencyKey: `seed:owner:${change.account}`,
      })
    }
  }
  if (month === REPLACEMENT.month) {
    await replaceMeter(db, {
      meterId: meterId(replacedMeter),
      finalValue: replacedAt(step),
      serial: newSerial,
      initialValue: 0,
      now: kyivInstant(REPLACEMENT.date, 11),
    })
  }
  if (heatingDays(month, HEATING_SEASONS).length > 0) {
    for (const { number } of HOUSES) {
      const consumption = (HEAT_CONSUMPTION[month] ?? 0) + number * 415
      await saveHeatReading(db, { houseId: houseId(number), month, consumption })
    }
  }
}

/**
 * Twelve closed months and the open one, made by the same repositories as real data, with fixed
 * dates and keys: every run writes the same rows, and running it again changes nothing.
 */
export async function seedDatabase(db: Db): Promise<void> {
  const [done] = await db
    .select()
    .from(schema.periodDrafts)
    .where(eq(schema.periodDrafts.month, OPEN_MONTH))
  if (done) return
  await seedDirectory(db)
  const months = monthsBetween(FIRST_MONTH, OPEN_MONTH)
  let previous: string | undefined
  for (const [step, month] of months.entries()) {
    const current = { month, step }
    await ensurePeriods(db, kyivInstant(firstDay(month), 8), FIRST_MONTH)
    await seedEvents(db, current)
    await remindOfReadings(db, kyivInstant(`${month}-20`, 10))
    await seedReadings(db, current)
    if (previous !== undefined) await seedPayments(db, current, previous)
    const closingDay = firstDay(nextMonth(month))
    const [period] = await db.select().from(schema.periods).where(eq(schema.periods.month, month))
    if (period?.status === 'open') {
      const at = month === OPEN_MONTH ? kyivInstant(`${month}-22`, 12) : kyivInstant(closingDay, 10)
      await calculatePeriod(db, month, at)
      if (month !== OPEN_MONTH) {
        await closePeriod(db, { month, userId: SEED_ACCOUNTANT, now: at })
      }
    }
    previous = month
  }
}
