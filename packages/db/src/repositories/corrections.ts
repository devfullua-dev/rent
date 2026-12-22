import { firstDay , monthOf } from '@kvartplata/domain'
import { deriveId } from '../ids.ts'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { Db, Tx } from '../client.ts'
import {
  accounts,
  apartmentFacts,
  apartments,
  corrections,
  heatReadings,
  periods,
  waterMeters,
  waterReadings,
} from '../schema/index.ts'
import { lockKey, lockLedger } from '../sql/locks.ts'
import { found, RepositoryError } from './errors.ts'
import { assertGrowing, meterChain, waterHistory } from './meters.ts'

export interface Reason {
  reason: string
  userId: string
  now: Date
  idempotencyKey: string
}

interface Subject {
  kind: string
  /** `null` for a correction of the whole house. */
  apartmentId: string | null
  houseId: string
  details: Record<string, string | number>
}

async function houseOf(db: Db, apartmentId: string): Promise<string> {
  const [apartment] = await db.select().from(apartments).where(eq(apartments.id, apartmentId))
  return found(apartment, 'apartment').houseId
}

/**
 * Records why data changed and applies the change once. Closed receipts stay as they are; the
 * next calculation bills the difference and refers to this record.
 */
async function correct(
  db: Db,
  { reason, userId, now, idempotencyKey }: Reason,
  { kind, apartmentId, houseId, details }: Subject,
  change: (tx: Tx) => Promise<void>,
): Promise<string> {
  if (reason.trim() === '') throw new RepositoryError('invalid', 'a reason is required')
  const id = deriveId('correction', idempotencyKey)
  return db.transaction(async (tx) => {
    await lockLedger(tx, 'shared')
    await lockKey(tx, apartmentId === null ? `house:${houseId}` : `meters:${apartmentId}`)
    const [repeated] = await tx
      .select()
      .from(corrections)
      .where(eq(corrections.idempotencyKey, idempotencyKey))
    if (repeated) {
      // What the first call found out itself, like the replaced date, is not asked of a repeat.
      const same =
        repeated.kind === kind &&
        repeated.apartmentId === apartmentId &&
        repeated.houseId === houseId &&
        Object.entries(details).every(
          ([key, value]) =>
            key === 'previousFrom' || (repeated.details as Record<string, unknown>)[key] === value,
        )
      if (!same) throw new RepositoryError('conflict', 'the key was used for another correction')
      return repeated.id
    }
    await change(tx)
    await tx.insert(corrections).values({
      id,
      kind,
      houseId,
      apartmentId,
      reason,
      details,
      createdBy: userId,
      createdAt: now,
      idempotencyKey,
    })
    return id
  })
}

/** A new accepted value for the reading of a past or current month. */
export async function correctReading(
  db: Db,
  input: Reason & { meterId: string; month: string; value: number },
): Promise<string> {
  const { meterId, month, value, userId, now, idempotencyKey } = input
  const [meter] = await db.select().from(waterMeters).where(eq(waterMeters.id, meterId))
  const { apartmentId, service } = found(meter, 'meter')
  const subject = {
    kind: 'reading',
    apartmentId,
    houseId: await houseOf(db, apartmentId),
    details: { meterId, service, month, value },
  }
  return correct(db, input, subject, async (tx) => {
    const chain = await tx
      .select()
      .from(waterMeters)
      .where(and(eq(waterMeters.apartmentId, apartmentId), eq(waterMeters.service, service)))
    const readings = await tx
      .select()
      .from(waterReadings)
      .where(inArray(waterReadings.meterId, chain.map((item) => item.id)))
    const [first] = await tx.select().from(periods).orderBy(asc(periods.month)).limit(1)
    const firstMonth = found(first, 'period').month
    if (month < firstMonth) throw new RepositoryError('invalid', 'no period for this month')
    if (service === 'heat') {
      const [oldest] = meterChain(chain)
      if (month < monthOf(found(oldest, 'meter').installedOn)) {
        throw new RepositoryError('invalid', 'the meter was not installed yet')
      }
      // The reading also shares out the months since the one before it, for the whole house.
      const since = readings
        .filter((item) => item.status === 'accepted' && item.month < month)
        .map((item) => item.month)
        .sort()
        .at(-1)
      if (since !== undefined) Object.assign(subject.details, { since })
    }
    const version =
      1 +
      Math.max(
        0,
        ...readings
          .filter((row) => row.meterId === meterId && row.month === month)
          .map((row) => row.version),
      )
    const row = {
      id: deriveId('reading', meterId, month, version),
      meterId,
      month,
      version,
      value,
      status: 'accepted' as const,
      submittedBy: userId,
      submittedAt: now,
      decidedBy: userId,
      decidedAt: now,
      idempotencyKey: `correction:${idempotencyKey}`,
    }
    const last = [month, ...readings.map((item) => item.month)].sort().at(-1) ?? month
    const history = waterHistory(meterChain(chain), [...readings, row], firstMonth, last)
    assertGrowing(history)
    await tx.insert(waterReadings).values(row)
  })
}

/** Area or registered residents from a date on. */
export async function correctApartmentFacts(
  db: Db,
  input: Reason & { apartmentId: string; validFrom: string; area: number; residents: number },
): Promise<string> {
  const { apartmentId, validFrom, area, residents } = input
  if (!Number.isSafeInteger(area) || area <= 0 || !Number.isSafeInteger(residents) || residents < 0) {
    throw new RepositoryError('invalid', 'area and residents must be whole numbers')
  }
  const subject = {
    kind: 'facts',
    apartmentId,
    houseId: await houseOf(db, apartmentId),
    details: { validFrom, area, residents },
  }
  return correct(db, input, subject, async (tx) => {
    await tx
      .insert(apartmentFacts)
      .values({ apartmentId, validFrom, area, residents })
      .onConflictDoUpdate({
        target: [apartmentFacts.apartmentId, apartmentFacts.validFrom],
        set: { area, residents },
      })
  })
}

/**
 * A new account for an owner from a date on. A second owner for the same day is refused by the
 * database.
 */
export async function changeOwner(
  db: Db,
  input: Reason & {
    apartmentId: string
    ownerId: string
    accountNumber: string
    validFrom: string
  },
): Promise<string> {
  const { apartmentId, ownerId, accountNumber, validFrom } = input
  const subject = {
    kind: 'owner',
    apartmentId,
    houseId: await houseOf(db, apartmentId),
    details: { ownerId, accountNumber, validFrom },
  }
  return correct(db, input, subject, async (tx) => {
    const written = await tx
      .insert(accounts)
      .values({
        id: deriveId('account', accountNumber),
        number: accountNumber,
        apartmentId,
        userId: ownerId,
        validFrom,
      })
      .onConflictDoNothing()
      .returning()
    if (written.length === 0) {
      throw new RepositoryError('conflict', 'the number is taken or the day already has an owner')
    }
  })
}

/**
 * Moves the day from which an account holds its apartment. It stays between its neighbours, and
 * the first owner cannot start after the first period: every day keeps exactly one owner.
 */
export async function moveOwnership(
  db: Db,
  input: Reason & { accountId: string; validFrom: string },
): Promise<string> {
  const { accountId, validFrom } = input
  const [account] = await db.select().from(accounts).where(eq(accounts.id, accountId))
  const { apartmentId, validFrom: previousFrom } = found(account, 'account')
  const subject = {
    kind: 'owner-date',
    apartmentId,
    houseId: await houseOf(db, apartmentId),
    details: { accountId, validFrom, previousFrom },
  }
  return correct(db, input, subject, async (tx) => {
    const owners = await tx
      .select()
      .from(accounts)
      .where(eq(accounts.apartmentId, apartmentId))
      .orderBy(asc(accounts.validFrom))
    const index = owners.findIndex((row) => row.id === accountId)
    const before = owners[index - 1]
    const after = owners[index + 1]
    const [first] = await tx.select().from(periods).orderBy(asc(periods.month)).limit(1)
    const start = firstDay(found(first, 'period').month)
    const fits =
      (before ? validFrom > before.validFrom : validFrom <= start) &&
      (!after || validFrom < after.validFrom)
    if (!fits) throw new RepositoryError('conflict', 'the date would leave a day without its owner')
    // As replaced under the lock: a concurrent move may have changed what was read before it.
    subject.details.previousFrom = found(owners[index], 'account').validFrom
    await tx.update(accounts).set({ validFrom }).where(eq(accounts.id, accountId))
  })
}

/** The house heat meter of a closed month; an open one is simply saved again. */
export async function correctHeatReading(
  db: Db,
  input: Reason & { houseId: string; month: string; consumption: number },
): Promise<string> {
  const { houseId, month, consumption } = input
  if (!Number.isSafeInteger(consumption) || consumption < 0) {
    throw new RepositoryError('invalid', 'consumption must be a whole non-negative number')
  }
  const subject = { kind: 'heat', apartmentId: null, houseId, details: { month, consumption } }
  return correct(db, input, subject, async (tx) => {
    const changed = await tx
      .update(heatReadings)
      .set({ consumption })
      .where(and(eq(heatReadings.houseId, houseId), eq(heatReadings.month, month)))
      .returning()
    found(changed[0], 'heat reading')
  })
}
