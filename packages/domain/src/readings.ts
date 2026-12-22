import type { LocalDate, Month } from '@kvartplata/contracts'
import { dayOfMonth, lastDay } from './calendar.ts'
import { DomainError } from './errors.ts'
import { splitExactly } from './exact.ts'
import { dateInMonth, daysInMonth, monthOf } from './kyiv-time.ts'
import { valueAt, type Dated } from './rules.ts'

export interface ReadingRules {
  windowFromDay: number
  windowToDay: number
  /** A consumption above `anomalyFactor` times the average needs a manager. */
  anomalyFactor: number
  averageMonths: number
}

export interface SubmissionWindow {
  open: boolean
  month: Month
  from: LocalDate
  to: LocalDate
}

export function submissionWindow(
  rules: readonly Dated<ReadingRules>[],
  today: LocalDate,
): SubmissionWindow {
  const { windowFromDay, windowToDay } = valueAt(rules, today, 'reading rules')
  const month = monthOf(today)
  const day = dayOfMonth(today)
  return {
    open: day >= windowFromDay && day <= windowToDay,
    month,
    from: dateInMonth(month, windowFromDay),
    to: dateInMonth(month, windowToDay),
  }
}

export function assertWindowOpen(rules: readonly Dated<ReadingRules>[], today: LocalDate): Month {
  const window = submissionWindow(rules, today)
  if (!window.open) throw new DomainError('window-closed', `${window.from}..${window.to}`)
  return window.month
}

/** One physical meter; `finalValue` is set when it was replaced. Values are thousandths of m³. */
export interface Meter {
  initialValue: number
  finalValue: number | null
}

/**
 * Turns the value shown by `meters[index]` into the volume measured since the first meter was
 * installed, so that a replacement does not break the sequence of readings.
 */
export function measuredVolume(meters: readonly Meter[], index: number, value: number): number {
  const meter = meters[index]
  if (!meter || !Number.isSafeInteger(value) || value < 0) {
    throw new DomainError('invalid-input', 'reading value')
  }
  if (value < meter.initialValue || (meter.finalValue !== null && value > meter.finalValue)) {
    throw new DomainError('reading-below-previous', 'value outside of the meter range')
  }
  let volume = value - meter.initialValue
  for (const replaced of meters.slice(0, index)) {
    if (replaced.finalValue === null) {
      throw new DomainError('invalid-input', 'a replaced meter has no final value')
    }
    volume += replaced.finalValue - replaced.initialValue
  }
  return volume
}

export function assertNotBelow(value: number, previous: number): void {
  if (value < previous) {
    throw new DomainError('reading-below-previous', `${String(value)} < ${String(previous)}`)
  }
}

/** Strictly more than `factor` times the average of the history; no history, no verdict. */
export function isAnomalous(
  consumption: number,
  history: readonly number[],
  rules: ReadingRules,
): boolean {
  const recent = history.slice(-rules.averageMonths)
  if (recent.length === 0) return false
  const total = recent.reduce((sum, item) => sum + item, 0)
  return consumption * recent.length > rules.anomalyFactor * total
}

/** The average of the last months, rounded half up to a thousandth. */
export function estimate(history: readonly number[], averageMonths: number): number | null {
  const recent = history.slice(-averageMonths)
  if (recent.length === 0) return null
  const total = recent.reduce((sum, item) => sum + item, 0)
  return Math.floor((2 * total + recent.length) / (2 * recent.length))
}

export interface MonthVolume {
  month: Month
  /** Measured volume at the accepted reading of the month, `null` when there is none. */
  volume: number | null
}

export interface TrueUp {
  /** The estimated month the difference belongs to. */
  month: Month
  quantity: number
}

export interface MonthConsumption {
  month: Month
  quantity: number
  estimated: boolean
  /** Neither a reading nor a history to estimate from: nothing can be billed yet. */
  unknown: boolean
  /** Differences with earlier estimates, billed in this month. */
  trueUps: TrueUp[]
}

/**
 * Consumption month by month, starting from the measured volume `baseline`.
 * A month without a reading is estimated. The next reading shares everything measured since the
 * previous one between all months of the gap by their length: the current month takes its share,
 * and each estimated month gets the difference between its share and the estimate. A month that
 * cannot even be estimated is marked unknown and takes its share with the next reading.
 */
export function consumptionSeries(
  baseline: number,
  months: readonly MonthVolume[],
  rules: readonly Dated<ReadingRules>[],
): MonthConsumption[] {
  const result: MonthConsumption[] = []
  const history: number[] = []
  let lastReal = baseline
  let pending: MonthConsumption[] = []
  for (const { month, volume } of months) {
    const { averageMonths } = valueAt(rules, lastDay(month), 'reading rules')
    let entry: MonthConsumption
    if (volume === null) {
      const quantity = estimate(history, averageMonths)
      entry = {
        month,
        quantity: quantity ?? 0,
        estimated: true,
        unknown: quantity === null,
        trueUps: [],
      }
      pending.push(entry)
    } else {
      assertNotBelow(volume, lastReal)
      const gap = [...pending.map((item) => item.month), month]
      const shares = splitExactly(
        volume - lastReal,
        gap.map((key) => ({ key, weight: BigInt(daysInMonth(key)) })),
      )
      const trueUps = pending.map((item) => ({
        month: item.month,
        quantity: (shares.get(item.month) ?? 0) - item.quantity,
      }))
      const quantity = shares.get(month) ?? 0
      entry = { month, quantity, estimated: false, unknown: false, trueUps }
      lastReal = volume
      pending = []
    }
    if (!entry.unknown) history.push(entry.quantity)
    result.push(entry)
  }
  return result
}
