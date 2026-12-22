import {
  assertNotBelow,
  measuredVolume,
  monthOf,
  monthsBetween,
  type WaterHistory,
} from '@kvartplata/domain'
import type { waterMeters, waterReadings } from '../schema/index.ts'

export type MeterRow = typeof waterMeters.$inferSelect
export type ReadingRow = typeof waterReadings.$inferSelect

/** The meters of one apartment and service in the order they were installed. */
export function meterChain(meters: readonly MeterRow[]): MeterRow[] {
  const end = (meter: MeterRow): string => meter.removedOn ?? '9999-12-31'
  return [...meters].sort((a, b) =>
    `${end(a)}${a.installedOn}` < `${end(b)}${b.installedOn}` ? -1 : 1,
  )
}

/**
 * The measured volume at the accepted reading of every month: the newest meter that was read,
 * and of its readings the newest version.
 */
export function waterHistory(
  meters: readonly MeterRow[],
  readings: readonly ReadingRow[],
  firstMonth: string,
  lastMonth: string,
): WaterHistory {
  const chain = meterChain(meters)
  const order = new Map(chain.map((meter, index) => [meter.id, index]))
  const counted = new Map<string, { index: number; version: number; value: number }>()
  for (const reading of readings) {
    const index = order.get(reading.meterId)
    if (index === undefined || reading.status !== 'accepted') continue
    const current = counted.get(reading.month)
    if (!current || index > current.index || (index === current.index && reading.version > current.version)) {
      counted.set(reading.month, { index, version: reading.version, value: reading.value })
    }
  }
  // A heat meter appears in the middle of the history: nothing is measured, or shared out, before.
  const [oldest] = chain
  const installed = oldest?.service === 'heat' ? monthOf(oldest.installedOn) : firstMonth
  return {
    baseline: 0,
    months: monthsBetween(installed > firstMonth ? installed : firstMonth, lastMonth).map((month) => {
      const reading = counted.get(month)
      return {
        month,
        volume: reading ? measuredVolume(chain, reading.index, reading.value) : null,
      }
    }),
  }
}

/** A corrected history must still only grow. */
export function assertGrowing({ baseline, months }: WaterHistory): void {
  let last = baseline
  for (const { volume } of months) {
    if (volume === null) continue
    assertNotBelow(volume, last)
    last = volume
  }
}
