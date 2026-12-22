import type { LocalDate, Month } from '@kvartplata/contracts'
import { firstDay } from './calendar.ts'
import { splitByOwner, type Apartment, type ChargeLine } from './charges.ts'
import { DomainError } from './errors.ts'
import { big } from './exact.ts'
import { heatBill, heatCharges, heatingDays, shareByArea, type HouseHeat } from './heat.ts'
import type { BillingRules } from './billing-rules.ts'
import type { Calculators } from './period.ts'
import { consumptionSeries, type MonthConsumption, type ReadingRules } from './readings.ts'
import { valueAt, type Dated } from './rules.ts'
import type { WaterHistory } from './period.ts'

export interface HeatMeterHistory {
  /** The first month the meter measured from its first day. */
  meteredFrom: Month
  /** From the month the meter was installed up to the calculated one, thousandths of Gcal. */
  history: WaterHistory
}

/** Kopiykas of a house bill that could not be shared, negative when the meters exceed it. */
export interface HeatShortfall {
  houseId: string
  month: Month
  amount: number
}

export interface IndividualHeat {
  billingRules: readonly Dated<BillingRules>[]
  readingRules: readonly Dated<ReadingRules>[]
  /** By apartment id. */
  meters: ReadonlyMap<string, HeatMeterHistory>
  /** House id by apartment id. */
  houseOf: ReadonlyMap<string, string>
  /** The calculated month: a metered month up to it needs a reading or a history. */
  month: Month
}

export interface HeatCalculation {
  heat: Calculators['heat']
  /** Of every month `heat` was asked for. */
  shortfalls: () => HeatShortfall[]
}

/** One line per owner for the heat an apartment's own meter measured in `sourceMonth`. */
function meteredLines(
  apartment: Apartment,
  quantity: number,
  line: Pick<ChargeLine, 'kind' | 'sourceMonth' | 'estimated'>,
  { seasons, tariffs }: HouseHeat,
): ChargeLine[] {
  const days: LocalDate[] = heatingDays(line.sourceMonth, seasons)
  if (days.length === 0) return []
  const weights = days.map((date) => ({
    date,
    weight: big(valueAt(tariffs.heat, date, 'tariff heat')),
  }))
  const total = heatBill(quantity, days, tariffs)
  return [...splitByOwner(apartment, total, weights)].map(([accountId, amount]) => ({
    apartmentId: apartment.id,
    accountId,
    service: 'heat',
    ...line,
    amount,
  }))
}

/**
 * A metered apartment pays for its own consumption, the others share the rest of the house bill
 * by area. A later reading that corrects an estimate of month M also changes the rest of M, so
 * that the bill of M is collected once: the recalculation of closed months bills the difference.
 */
export function individualHeat(data: IndividualHeat): HeatCalculation {
  const series = new Map<string, Map<Month, MonthConsumption>>()
  const shortfalls = new Map<string, HeatShortfall>()

  const isMetered = (apartment: Apartment, month: Month): boolean => {
    const meter = data.meters.get(apartment.id)
    if (!meter || month < meter.meteredFrom) return false
    return valueAt(data.billingRules, firstDay(month), 'billing rules').individualHeat
  }

  // Only heating months take part: what was measured between two readings is heat of the
  // heating months, not of the summer between them.
  const seriesOf = (apartment: Apartment, house: HouseHeat): Map<Month, MonthConsumption> => {
    const known = series.get(apartment.id)
    if (known) return known
    const history = data.meters.get(apartment.id)?.history
    const months = history?.months.filter(
      ({ month }) => heatingDays(month, house.seasons).length > 0,
    )
    const entries = consumptionSeries(history?.baseline ?? 0, months ?? [], data.readingRules)
    const made = new Map(entries.map((entry) => [entry.month, entry]))
    series.set(apartment.id, made)
    return made
  }

  /** What the apartment pays for `month`: its estimate or share, and the true-ups known by now. */
  const paidFor = (apartment: Apartment, month: Month, house: HouseHeat): ChargeLine[] => {
    const entries = seriesOf(apartment, house)
    const own = entries.get(month)
    if (!own || (month === data.month && own.unknown)) {
      if (month === data.month) {
        throw new DomainError('no-history', `apartment ${String(apartment.number)} for ${month}`)
      }
      throw new DomainError('invalid-input', `no heat history of ${apartment.id} for ${month}`)
    }
    const lines = meteredLines(
      apartment,
      own.quantity,
      { kind: 'service', sourceMonth: month, estimated: own.estimated },
      house,
    )
    for (const entry of entries.values()) {
      for (const trueUp of entry.trueUps.filter((item) => item.month === month)) {
        const line = { kind: 'true-up', sourceMonth: month, estimated: false } as const
        lines.push(...meteredLines(apartment, trueUp.quantity, line, house))
      }
    }
    return lines
  }

  const ofMonth = (house: HouseHeat): ChargeLine[] => {
    const { month, apartments, consumption, seasons, tariffs } = house
    const metered = apartments.filter((apartment) => isMetered(apartment, month))
    const days = heatingDays(month, seasons)
    if (metered.length === 0 || days.length === 0) return heatCharges(house)
    if (consumption === null) throw new DomainError('no-history', `house heat meter of ${month}`)

    const paid = metered.flatMap((apartment) => paidFor(apartment, month, house))
    const rest =
      heatBill(consumption, days, tariffs) - paid.reduce((sum, line) => sum + line.amount, 0)
    const others = apartments.filter((apartment) => !metered.includes(apartment))
    if (rest < 0 || (rest > 0 && others.length === 0)) {
      const houseId = data.houseOf.get(metered[0]?.id ?? '')
      if (houseId === undefined) throw new DomainError('invalid-input', 'apartment without a house')
      shortfalls.set(`${houseId}/${month}`, { houseId, month, amount: rest })
    }
    const total = others.length === 0 ? 0 : Math.max(rest, 0)
    return [
      // The true-ups of `month` itself are not known before a later one.
      ...paid.filter((line) => line.kind === 'service'),
      ...shareByArea({ month, apartments: others, days, total, tariffs }),
    ]
  }

  /** The differences with earlier estimates that the reading of the calculated month brought. */
  const trueUpsIn = (house: HouseHeat): ChargeLine[] =>
    house.apartments
      .flatMap((apartment) => {
        const meter = data.meters.get(apartment.id)
        if (!meter || house.month < meter.meteredFrom) return []
        const entry = seriesOf(apartment, house).get(house.month)
        return (entry?.trueUps ?? [])
          .filter((trueUp) => isMetered(apartment, trueUp.month))
          .flatMap((trueUp) => {
            const line = { kind: 'true-up', sourceMonth: trueUp.month, estimated: false } as const
            return meteredLines(apartment, trueUp.quantity, line, house)
          })
      })

  return {
    heat: (house) => [...ofMonth(house), ...trueUpsIn(house)],
    shortfalls: () => [...shortfalls.values()],
  }
}
