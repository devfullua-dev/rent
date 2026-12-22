import {
  assertWindowOpen,
  consumptionSeries,
  isAnomalous,
  kyivDate,
  measuredVolume,
  valueAt,
} from '@kvartplata/domain'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { Db, Tx } from '../client.ts'
import { deriveId } from '../ids.ts'
import { apartments, heatReadings, periods, waterMeters, waterReadings } from '../schema/index.ts'
import { lockKey, lockKeys, lockLedger } from '../sql/locks.ts'
import { found, RepositoryError } from './errors.ts'
import {
  assertGrowing,
  meterChain,
  waterHistory,
  type MeterRow,
  type ReadingRow,
} from './meters.ts'
import { holdersOn } from './views-account.ts'
import { loadRules, type Rules } from './rules.ts'

export interface Submission {
  meterId: string
  /** What the meter shows, thousandths of m³. */
  value: number
  userId: string
  idempotencyKey: string
}

export interface SubmittedReading {
  id: string
  month: string
  status: ReadingRow['status']
}

async function metersOf(tx: Tx, meterId: string) {
  const [meter] = await tx.select().from(waterMeters).where(eq(waterMeters.id, meterId))
  const target = found(meter, 'meter')
  await lockKey(tx, `meters:${target.apartmentId}`)
  const chain = await tx
    .select()
    .from(waterMeters)
    .where(
      and(
        eq(waterMeters.apartmentId, target.apartmentId),
        eq(waterMeters.service, target.service),
      ),
    )
  const readings = await tx
    .select()
    .from(waterReadings)
    .where(inArray(waterReadings.meterId, chain.map((item) => item.id)))
    .orderBy(asc(waterReadings.month), asc(waterReadings.version))
  const meters = meterChain(chain)
  // Read again under the lock: a concurrent replacement may have closed the meter.
  return { meters, readings, meter: found(meters.find((item) => item.id === meterId), 'meter') }
}

interface Batch {
  rules: Rules
  firstMonth: string
  now: Date
  meters: MeterRow[]
  /** Readings of those meters, the ones of this batch included as they are taken. */
  readings: ReadingRow[]
  byKey: Map<string, ReadingRow>
}

function submit(batch: Batch, submission: Submission): { reading: ReadingRow; fresh: boolean } {
  const { rules, firstMonth, now } = batch
  const { meterId, value, userId, idempotencyKey } = submission
  const meter = found(
    batch.meters.find((item) => item.id === meterId),
    'meter',
  )
  // A repeat is answered before the current state is looked at: the window may have closed.
  const repeated = batch.byKey.get(idempotencyKey)
  if (repeated) {
    if (repeated.meterId !== meterId || repeated.value !== value) {
      throw new RepositoryError('conflict', 'the key was used for another reading')
    }
    return { reading: repeated, fresh: false }
  }
  const month = assertWindowOpen(rules.readingRules, kyivDate(now))
  if (meter.removedOn !== null) {
    throw new RepositoryError('conflict', 'the meter was replaced')
  }
  const meters = meterChain(
    batch.meters.filter(
      (item) => item.apartmentId === meter.apartmentId && item.service === meter.service,
    ),
  )
  const chain = new Set(meters.map((item) => item.id))
  const readings = batch.readings.filter((reading) => chain.has(reading.meterId))
  const history = waterHistory(
    meters,
    readings.filter((reading) => reading.month < month),
    firstMonth,
    month,
  )
  const volume = measuredVolume(meters, meters.indexOf(meter), value)
  const series = consumptionSeries(
    history.baseline,
    [...history.months.slice(0, -1), { month, volume }],
    rules.readingRules,
  )
  const earlier = series.slice(0, -1).filter((entry) => !entry.unknown)
  const anomalous = isAnomalous(
    series.at(-1)?.quantity ?? 0,
    earlier.map((entry) => entry.quantity),
    valueAt(rules.readingRules, kyivDate(now), 'reading rules'),
  )
  const version =
    1 +
    Math.max(
      0,
      ...readings
        .filter((reading) => reading.meterId === meterId && reading.month === month)
        .map((reading) => reading.version),
    )
  const reading: ReadingRow = {
    id: deriveId('reading', meterId, month, version),
    meterId,
    month,
    version,
    value,
    status: anomalous ? 'pending' : 'accepted',
    submittedBy: userId,
    submittedAt: now,
    decidedBy: null,
    decidedAt: null,
    idempotencyKey,
  }
  return { reading, fresh: true }
}

/** Everything the batch needs, read once, after the apartments are locked. */
async function loadBatch(tx: Tx, submissions: readonly Submission[], now: Date): Promise<Batch> {
  const [first] = await tx.select().from(periods).orderBy(asc(periods.month)).limit(1)
  const firstMonth = found(first, 'period').month
  const rules = await loadRules(tx)
  const submitted = await tx
    .select()
    .from(waterMeters)
    .where(inArray(waterMeters.id, submissions.map((item) => item.meterId)))
  const apartments = [...new Set(submitted.map((meter) => meter.apartmentId))]
  await lockKeys(tx, apartments.map((id) => `meters:${id}`))
  const meters = await tx
    .select()
    .from(waterMeters)
    .where(inArray(waterMeters.apartmentId, apartments))
  const readings = await tx
    .select()
    .from(waterReadings)
    .where(inArray(waterReadings.meterId, meters.map((meter) => meter.id)))
    .orderBy(asc(waterReadings.month), asc(waterReadings.version))
  const repeated = await tx
    .select()
    .from(waterReadings)
    .where(inArray(waterReadings.idempotencyKey, submissions.map((item) => item.idempotencyKey)))
  return {
    rules,
    firstMonth,
    now,
    meters,
    readings,
    byKey: new Map(repeated.map((reading) => [reading.idempotencyKey, reading])),
  }
}

/**
 * Anything new needs the apartment to be the sender's today; what someone sent before stays
 * theirs to repeat.
 */
async function assertHolders(
  tx: Tx,
  { byKey, meters, now }: Batch,
  submissions: readonly Submission[],
): Promise<void> {
  const fresh = submissions.filter((item) => {
    const sent = byKey.get(item.idempotencyKey)
    return sent?.meterId !== item.meterId || sent.submittedBy !== item.userId
  })
  if (fresh.length === 0) return
  const apartmentOf = new Map(meters.map((meter) => [meter.id, meter.apartmentId]))
  const holders = await holdersOn(tx, [...new Set(apartmentOf.values())], kyivDate(now))
  for (const { meterId, userId } of fresh) {
    const apartment = apartmentOf.get(meterId)
    if (apartment === undefined) throw new RepositoryError('not-found', 'meter does not exist')
    if (holders.get(apartment)?.userId !== userId) {
      throw new RepositoryError('forbidden', 'the apartment is not yours')
    }
  }
}

/**
 * Takes readings of the current window, all or none. A consumption far above the average waits
 * for a manager.
 */
export async function submitWaterReadings(
  db: Db,
  submissions: readonly Submission[],
  now: Date,
  options: { holderOnly?: boolean } = {},
): Promise<SubmittedReading[]> {
  if (submissions.length === 0) return []
  return db.transaction(async (tx) => {
    await lockLedger(tx, 'shared')
    const batch = await loadBatch(tx, submissions, now)
    // Checked under the locks of the apartments, so an owner change cannot slip in between.
    if (options.holderOnly === true) await assertHolders(tx, batch, submissions)
    const written: ReadingRow[] = []
    const results = submissions.map((submission) => {
      const { reading, fresh } = submit(batch, submission)
      if (fresh) {
        written.push(reading)
        batch.readings.push(reading)
        batch.byKey.set(reading.idempotencyKey, reading)
      }
      return { id: reading.id, month: reading.month, status: reading.status }
    })
    if (written.length > 0) await tx.insert(waterReadings).values(written)
    return results
  })
}

async function assertFits(tx: Tx, candidate: ReadingRow): Promise<void> {
  const { meters, readings } = await metersOf(tx, candidate.meterId)
  const [first] = await tx.select().from(periods).orderBy(asc(periods.month)).limit(1)
  const accepted = readings.map((row) =>
    row.id === candidate.id ? { ...row, status: 'accepted' as const } : row,
  )
  const last = readings.map((row) => row.month).sort().at(-1) ?? candidate.month
  assertGrowing(waterHistory(meters, accepted, found(first, 'period').month, last))
}

/** A manager accepts or rejects a reading that waits for a decision. */
export async function decideReading(
  db: Db,
  input: { readingId: string; decision: 'accepted' | 'rejected'; userId: string; now: Date },
): Promise<void> {
  const { readingId, decision, userId, now } = input
  await db.transaction(async (tx) => {
    await lockLedger(tx, 'shared')
    const [seen] = await tx.select().from(waterReadings).where(eq(waterReadings.id, readingId))
    // The apartment before the row, as everywhere; then the row is read again under the lock.
    await metersOf(tx, found(seen, 'reading').meterId)
    const [row] = await tx
      .select()
      .from(waterReadings)
      .where(eq(waterReadings.id, readingId))
      .for('update')
    const reading = found(row, 'reading')
    if (reading.status === decision) return
    if (reading.status !== 'pending') {
      throw new RepositoryError('conflict', `the reading is already ${reading.status}`)
    }
    // Later months may have been read meanwhile: an accepted value must not break the sequence.
    if (decision === 'accepted') await assertFits(tx, reading)
    await tx
      .update(waterReadings)
      .set({ status: decision, decidedBy: userId, decidedAt: now })
      .where(eq(waterReadings.id, readingId))
  })
}

export interface Replacement {
  meterId: string
  finalValue: number
  serial: string
  initialValue: number
  now: Date
}

/** Closes the old meter at its final value and installs the new one. */
export async function replaceMeter(db: Db, input: Replacement): Promise<string> {
  const { meterId, finalValue, serial, initialValue, now } = input
  return db.transaction(async (tx) => {
    await lockLedger(tx, 'shared')
    const { meters, readings, meter } = await metersOf(tx, meterId)
    const [repeated] = await tx.select().from(waterMeters).where(eq(waterMeters.serial, serial))
    if (repeated) {
      const same =
        meters.some((item) => item.id === repeated.id) &&
        meter.finalValue === finalValue &&
        repeated.initialValue === initialValue
      if (!same) throw new RepositoryError('conflict', 'the serial number is in use')
      return repeated.id
    }
    if (meter.removedOn !== null) throw new RepositoryError('conflict', 'the meter was replaced')
    const highest = Math.max(
      meter.initialValue,
      ...readings
        .filter((reading) => reading.meterId === meterId && reading.status !== 'rejected')
        .map((reading) => reading.value),
    )
    if (finalValue < highest || initialValue < 0) {
      throw new RepositoryError('invalid', 'the values do not continue the readings')
    }
    const removedOn = kyivDate(now)
    await tx
      .update(waterMeters)
      .set({ finalValue, removedOn })
      .where(and(eq(waterMeters.id, meterId), isNull(waterMeters.removedOn)))
    const id = deriveId('meter', serial)
    await tx.insert(waterMeters).values({
      id,
      apartmentId: meter.apartmentId,
      service: meter.service,
      serial,
      installedOn: removedOn,
      initialValue,
    })
    return id
  })
}

export interface HeatInstallation {
  apartmentId: string
  serial: string
  /** Thousandths of Gcal. */
  initialValue: number
  now: Date
}

/** Gives an apartment its own heat meter; a repeat with the same serial returns the same id. */
export async function installHeatMeter(db: Db, input: HeatInstallation): Promise<string> {
  const { apartmentId, serial, initialValue, now } = input
  if (!Number.isSafeInteger(initialValue) || initialValue < 0) {
    throw new RepositoryError('invalid', 'the initial value must be a whole non-negative number')
  }
  return db.transaction(async (tx) => {
    await lockLedger(tx, 'shared')
    const [apartment] = await tx.select().from(apartments).where(eq(apartments.id, apartmentId))
    found(apartment, 'apartment')
    await lockKey(tx, `meters:${apartmentId}`)
    // Nothing is returned when the serial is taken or the apartment has an active heat meter.
    await tx
      .insert(waterMeters)
      .values({
        id: deriveId('meter', serial),
        apartmentId,
        service: 'heat',
        serial,
        installedOn: kyivDate(now),
        initialValue,
      })
      .onConflictDoNothing()
    const [meter] = await tx.select().from(waterMeters).where(eq(waterMeters.serial, serial))
    if (!meter) throw new RepositoryError('conflict', 'the apartment already has a heat meter')
    const same =
      meter.apartmentId === apartmentId &&
      meter.service === 'heat' &&
      meter.initialValue === initialValue
    if (!same) throw new RepositoryError('conflict', 'the serial number is in use')
    return meter.id
  })
}

/** The house heat meter for a month that is still open. */
export async function saveHeatReading(
  db: Db,
  input: { houseId: string; month: string; consumption: number },
): Promise<void> {
  const { houseId, month, consumption } = input
  if (!Number.isSafeInteger(consumption) || consumption < 0) {
    throw new RepositoryError('invalid', 'consumption must be a whole non-negative number')
  }
  await db.transaction(async (tx) => {
    await lockLedger(tx, 'shared')
    const [saved] = await tx
      .select()
      .from(heatReadings)
      .where(and(eq(heatReadings.houseId, houseId), eq(heatReadings.month, month)))
    if (saved?.consumption === consumption) return
    const [period] = await tx.select().from(periods).where(eq(periods.month, month))
    if (found(period, 'period').status !== 'open') {
      throw new RepositoryError('conflict', 'a closed month is changed by a correction')
    }
    await tx
      .insert(heatReadings)
      .values({ houseId, month, consumption })
      .onConflictDoUpdate({
        target: [heatReadings.houseId, heatReadings.month],
        set: { consumption },
      })
  })
}
