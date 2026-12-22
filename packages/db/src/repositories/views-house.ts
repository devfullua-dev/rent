/** What a manager sees of a house, and which house an object belongs to. */
import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm'
import type { Db } from '../client.ts'
import {
  accounts,
  apartmentFacts,
  apartments,
  appliedCorrections,
  corrections,
  heatReadings,
  heatShortfalls,
  houseManagers,
  houses,
  periods,
  users,
  waterMeters,
  waterReadings,
} from '../schema/index.ts'
import { found } from './errors.ts'
import { shownBefore } from './views-account.ts'

export interface ManagedObject {
  kind: 'house' | 'apartment' | 'meter' | 'reading' | 'account'
  id: string
}

async function houseIdOf(db: Db, { kind, id }: ManagedObject): Promise<string | undefined> {
  if (kind === 'house') {
    const [row] = await db.select({ id: houses.id }).from(houses).where(eq(houses.id, id))
    return row?.id
  }
  const house = { houseId: apartments.houseId }
  const [row] =
    kind === 'apartment'
      ? await db.select(house).from(apartments).where(eq(apartments.id, id))
      : kind === 'account'
        ? await db
            .select(house)
            .from(accounts)
            .innerJoin(apartments, eq(apartments.id, accounts.apartmentId))
            .where(eq(accounts.id, id))
        : kind === 'meter'
          ? await db
              .select(house)
              .from(waterMeters)
              .innerJoin(apartments, eq(apartments.id, waterMeters.apartmentId))
              .where(eq(waterMeters.id, id))
          : await db
              .select(house)
              .from(waterReadings)
              .innerJoin(waterMeters, eq(waterMeters.id, waterReadings.meterId))
              .innerJoin(apartments, eq(apartments.id, waterMeters.apartmentId))
              .where(eq(waterReadings.id, id))
  return row?.houseId
}

/** `null` when the object does not exist; otherwise its house and whether the user runs it. */
export async function placeOf(
  db: Db,
  object: ManagedObject,
  managerId: string,
): Promise<{ houseId: string; managed: boolean } | null> {
  const houseId = await houseIdOf(db, object)
  if (houseId === undefined) return null
  const runs = await db
    .select()
    .from(houseManagers)
    .where(and(eq(houseManagers.houseId, houseId), eq(houseManagers.userId, managerId)))
  return { houseId, managed: runs.length > 0 }
}

export async function userRole(db: Db, userId: string) {
  const [row] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId))
  return row?.role
}

const houseColumns = { id: houses.id, number: houses.number, address: houses.address }

export function managedHouses(db: Db, managerId: string) {
  return db
    .select(houseColumns)
    .from(houses)
    .innerJoin(houseManagers, eq(houseManagers.houseId, houses.id))
    .where(eq(houseManagers.userId, managerId))
    .orderBy(asc(houses.number))
}

export async function houseDetails(db: Db, houseId: string, today: string) {
  const [house] = await db.select(houseColumns).from(houses).where(eq(houses.id, houseId))
  const flats = await db
    .select()
    .from(apartments)
    .where(eq(apartments.houseId, houseId))
    .orderBy(asc(apartments.number))
  const ids = flats.map((flat) => flat.id)
  const facts = await db
    .select()
    .from(apartmentFacts)
    .where(and(inArray(apartmentFacts.apartmentId, ids), lte(apartmentFacts.validFrom, today)))
    .orderBy(asc(apartmentFacts.validFrom))
  const factsOf = new Map(facts.map((row) => [row.apartmentId, row]))
  const holders = await db
    .select({ account: accounts, ownerName: users.name })
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(inArray(accounts.apartmentId, ids))
    .orderBy(asc(accounts.validFrom))
  const meters = await db
    .select()
    .from(waterMeters)
    .where(inArray(waterMeters.apartmentId, ids))
    .orderBy(asc(waterMeters.service), asc(waterMeters.installedOn))
  const owners = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.role, 'owner'))
    .orderBy(asc(users.name), asc(users.id))
  return {
    house: found(house, 'house'),
    apartments: flats.map(({ id, number, entrance }) => {
      const current = found(factsOf.get(id), 'apartment facts')
      return {
        id,
        number,
        entrance,
        area: current.area,
        residents: current.residents,
        accounts: holders
          .filter(({ account }) => account.apartmentId === id)
          .map(({ account, ownerName }) => ({
            accountId: account.id,
            number: account.number,
            ownerId: account.userId,
            ownerName,
            validFrom: account.validFrom,
          })),
        meters: meters
          .filter((meter) => meter.apartmentId === id)
          .map((meter) => ({
            meterId: meter.id,
            service: meter.service,
            serial: meter.serial,
            removedOn: meter.removedOn,
          })),
      }
    }),
    owners,
  }
}

/** Every reading that waits for a decision, a superseded one too: each blocks the closing. */
export async function pendingReadings(db: Db, houseId: string) {
  const waiting = await db
    .select({ reading: waterReadings, meter: waterMeters, apartment: apartments.number })
    .from(waterReadings)
    .innerJoin(waterMeters, eq(waterMeters.id, waterReadings.meterId))
    .innerJoin(apartments, eq(apartments.id, waterMeters.apartmentId))
    .where(and(eq(apartments.houseId, houseId), eq(waterReadings.status, 'pending')))
    .orderBy(asc(waterReadings.month), asc(apartments.number), asc(waterReadings.submittedAt))
  const history = await db
    .select()
    .from(waterReadings)
    .where(inArray(waterReadings.meterId, waiting.map((row) => row.meter.id)))
  return waiting.map(({ reading, meter, apartment }) => ({
    readingId: reading.id,
    apartment,
    meterId: meter.id,
    service: meter.service,
    month: reading.month,
    value: reading.value,
    previous: shownBefore(meter, history, reading.month),
    submittedAt: reading.submittedAt,
  }))
}

/** The heat meter of every period, newest first; `null` where nothing was saved. */
export async function heatByMonth(db: Db, houseId: string) {
  const rows = await db
    .select({
      month: periods.month,
      status: periods.status,
      consumption: heatReadings.consumption,
      undistributed: heatShortfalls.amount,
    })
    .from(periods)
    .leftJoin(
      heatReadings,
      and(eq(heatReadings.month, periods.month), eq(heatReadings.houseId, houseId)),
    )
    .leftJoin(
      heatShortfalls,
      and(eq(heatShortfalls.month, periods.month), eq(heatShortfalls.houseId, houseId)),
    )
    .orderBy(desc(periods.month))
  return rows.map(({ month, status, consumption, undistributed }) => ({
    month,
    consumption,
    closed: status === 'closed',
    ...(undistributed !== null && { undistributed }),
  }))
}

export function houseCorrections(db: Db, houseId: string) {
  return db
    .select({
      id: corrections.id,
      kind: corrections.kind,
      apartment: apartments.number,
      reason: corrections.reason,
      details: corrections.details,
      createdAt: corrections.createdAt,
      appliedMonth: appliedCorrections.month,
    })
    .from(corrections)
    .leftJoin(apartments, eq(apartments.id, corrections.apartmentId))
    .leftJoin(appliedCorrections, eq(appliedCorrections.correctionId, corrections.id))
    .where(eq(corrections.houseId, houseId))
    .orderBy(desc(corrections.createdAt), asc(corrections.id))
}
