import type { LocalDate, Month } from '@kvartplata/contracts'
import { daysOf } from './calendar.ts'
import { factsOn, splitByOwner, type Apartment, type ChargeLine, type Tariffs } from './charges.ts'
import { DomainError } from './errors.ts'
import { big, roundHalfUp, splitExactly } from './exact.ts'
import { valueAt } from './rules.ts'

/** Heating seasons are data; both ends belong to the season. */
export interface Season {
  startsOn: LocalDate
  endsOn: LocalDate
}

export function heatingDays(month: Month, seasons: readonly Season[]): LocalDate[] {
  return daysOf(month).filter((date) =>
    seasons.some((season) => season.startsOn <= date && date <= season.endsOn),
  )
}

/** The bill of the house meter; `consumption` is in thousandths of Gcal. */
export function heatBill(consumption: number, days: readonly LocalDate[], tariffs: Tariffs): number {
  if (days.length === 0) return 0
  const numerator = days.reduce(
    (sum, date) => sum + big(valueAt(tariffs.heat, date, 'tariff heat')) * big(consumption),
    0n,
  )
  return roundHalfUp(numerator, 1000n * big(days.length))
}

export interface HouseHeat {
  month: Month
  apartments: readonly Apartment[]
  /** Consumption of the house meter, `null` when it was not read. */
  consumption: number | null
  seasons: readonly Season[]
  tariffs: Tariffs
}

export interface AreaShare {
  month: Month
  apartments: readonly Apartment[]
  days: readonly LocalDate[]
  /** Kopiykas to share. */
  total: number
  tariffs: Tariffs
}

/**
 * The amount is shared by area so that the kopiykas of all apartments add up to it exactly;
 * spare kopiykas go to the largest remainders, ties to the lower apartment number.
 */
export function shareByArea({ month, apartments, days, total, tariffs }: AreaShare): ChargeLine[] {
  const ordered = [...apartments].sort((a, b) => a.number - b.number)
  const shares = splitExactly(
    total,
    ordered.map((apartment) => ({
      key: apartment.id,
      weight: days.reduce((sum, date) => sum + big(factsOn(apartment, date).area), 0n),
    })),
  )
  return ordered.flatMap((apartment) => {
    const weights = days.map((date) => ({
      date,
      weight: big(valueAt(tariffs.heat, date, 'tariff heat')) * big(factsOn(apartment, date).area),
    }))
    return [...splitByOwner(apartment, shares.get(apartment.id) ?? 0, weights)].map(
      ([accountId, amount]): ChargeLine => ({
        apartmentId: apartment.id,
        accountId,
        service: 'heat',
        kind: 'service',
        sourceMonth: month,
        amount,
        estimated: false,
      }),
    )
  })
}

export function heatCharges({
  month,
  apartments,
  consumption,
  seasons,
  tariffs,
}: HouseHeat): ChargeLine[] {
  const days = heatingDays(month, seasons)
  if (days.length === 0) return []
  if (consumption === null) throw new DomainError('no-history', `house heat meter of ${month}`)
  const total = heatBill(consumption, days, tariffs)
  return shareByArea({ month, apartments, days, total, tariffs })
}
