import { kyivInstant, STATEMENT_HEADER } from '@kvartplata/domain'
import { asc, eq } from 'drizzle-orm'
import type { Db } from '../client.ts'
import { deriveId } from '../ids.ts'
import { calculatePeriod, closePeriod, ensurePeriods } from '../repositories/periods.ts'
import { submitWaterReadings, type SubmittedReading } from '../repositories/readings.ts'
import * as schema from '../schema/index.ts'

/** A house of two flats, small enough to check every kopiyka by hand. */
export const id = (key: string): string => deriveId('world', key)
export const ACCOUNTANT = id('accountant')
export const MANAGER = id('manager')
export const HOUSE = id('house')
export const FLATS = [
  { key: 'one', number: 1, area: 5000, residents: 2, account: '0001' },
  { key: 'two', number: 2, area: 2500, residents: 1, account: '0002' },
]
export const apartmentOf = (key: string): string => id(`apartment-${key}`)
export const accountOf = (number: string): string => deriveId('account', number)
export const meterOf = (key: string, service: 'water_cold' | 'water_hot' = 'water_cold'): string =>
  id(`meter-${key}-${service}`)

export async function createWorld(db: Db, firstMonth = '2027-01'): Promise<void> {
  const users = [
    { id: ACCOUNTANT, name: 'a', role: 'accountant' as const },
    { id: MANAGER, name: 'm', role: 'manager' as const },
    ...FLATS.map((flat) => ({ id: id(flat.account), name: flat.key, role: 'owner' as const })),
    { id: id('newcomer'), name: 'n', role: 'owner' as const },
  ]
  await db.insert(schema.users).values(users.map((user) => ({ ...user, locale: 'uk' as const })))
  await db.insert(schema.houses).values({ id: HOUSE, number: 1, address: 'x' })
  const rule = { validFrom: '2025-01-01', requiredEngine: 1 }
  await db.insert(schema.tariffs).values(
    (
      [
        ['maintenance', 900],
        ['water_cold', 3000],
        ['water_hot', 9000],
        ['waste', 3000],
        ['heat', 100_000],
      ] as const
    ).map(([service, price]) => ({ ...rule, service, price })),
  )
  await db.insert(schema.readingRules).values({
    ...rule,
    windowFromDay: 20,
    windowToDay: 25,
    anomalyFactor: 3,
    averageMonths: 3,
    reminderHour: 9,
  })
  await db.insert(schema.penaltyRules).values({ ...rule, dailyRate: 1000, overdueDay: 21 })
  for (const flat of FLATS) {
    const apartmentId = apartmentOf(flat.key)
    await db
      .insert(schema.apartments)
      .values({ id: apartmentId, houseId: HOUSE, number: flat.number, entrance: 1 })
    await db.insert(schema.apartmentFacts).values({
      apartmentId,
      validFrom: '2025-01-01',
      area: flat.area,
      residents: flat.residents,
    })
    await db.insert(schema.accounts).values({
      id: accountOf(flat.account),
      number: flat.account,
      apartmentId,
      userId: id(flat.account),
      validFrom: '2025-01-01',
    })
    await db.insert(schema.waterMeters).values(
      (['water_cold', 'water_hot'] as const).map((service) => ({
        id: meterOf(flat.key, service),
        apartmentId,
        service,
        serial: `${flat.key}-${service}`,
        installedOn: '2025-01-01',
        initialValue: 0,
      })),
    )
  }
  await ensurePeriods(db, kyivInstant(`${firstMonth}-01`, 8), firstMonth)
}

/** Reads every meter on the 22nd: the cold ones show `cold`, the hot ones zero. */
export async function read(
  db: Db,
  month: string,
  cold: Record<string, number>,
): Promise<SubmittedReading[]> {
  const now = kyivInstant(`${month}-22`, 12)
  await ensurePeriods(db, now)
  return submitWaterReadings(
    db,
    FLATS.flatMap((flat) =>
      (['water_cold', 'water_hot'] as const).flatMap((service) => {
        const value = service === 'water_cold' ? cold[flat.key] : 0
        const meterId = meterOf(flat.key, service)
        return value === undefined
          ? []
          : [{ meterId, value, userId: MANAGER, idempotencyKey: `${meterId}:${month}` }]
      }),
    ),
    now,
  )
}

export async function close(db: Db, month: string): Promise<void> {
  const [year = 0, index = 0] = month.split('-').map(Number)
  const next = index === 12 ? `${String(year + 1)}-01` : `${String(year)}-${String(index + 1).padStart(2, '0')}`
  const now = kyivInstant(`${next}-01`, 10)
  await ensurePeriods(db, now)
  await calculatePeriod(db, month, now)
  await closePeriod(db, { month, userId: ACCOUNTANT, now })
}

export function statement(...rows: [date: string, amount: string, reference: string, purpose: string][]): string {
  return [STATEMENT_HEADER, ...rows.map((row) => row.join(';'))].join('\n')
}

export async function receiptOf(db: Db, month: string, account: string) {
  const all = await db
    .select()
    .from(schema.receipts)
    .where(eq(schema.receipts.accountId, accountOf(account)))
    .orderBy(asc(schema.receipts.month))
  return all.find((receipt) => receipt.month === month)
}
