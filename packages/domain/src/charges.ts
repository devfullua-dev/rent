import type { LocalDate, Month } from '@kvartplata/contracts'
import { daysOf } from './calendar.ts'
import { DomainError } from './errors.ts'
import { big, roundHalfUp, splitExactly } from './exact.ts'
import { daysInMonth } from './kyiv-time.ts'
import { ruleAt, valueAt, type Dated } from './rules.ts'

export type Service = 'maintenance' | 'water_cold' | 'water_hot' | 'waste' | 'heat'
export type WaterService = 'water_cold' | 'water_hot'

/** Kopiykas per unit: m² for maintenance, m³ for water, resident for waste, Gcal for heat. */
export type Tariffs = Record<Service, readonly Dated<number>[]>

export interface ApartmentFacts {
  /** Area in hundredths of m². */
  area: number
  residents: number
}

export interface Ownership {
  accountId: string
}

export interface Apartment {
  id: string
  number: number
  facts: readonly Dated<ApartmentFacts>[]
  owners: readonly Dated<Ownership>[]
}

export interface ChargeLine {
  apartmentId: string
  accountId: string
  service: Service
  /** `true-up` is the difference with an estimate of `sourceMonth`. */
  kind: 'service' | 'true-up'
  sourceMonth: Month
  amount: number
  estimated: boolean
}

export interface DayWeight {
  date: LocalDate
  weight: bigint
}

export function factsOn(apartment: Apartment, date: LocalDate): ApartmentFacts {
  return valueAt(apartment.facts, date, `facts of apartment ${String(apartment.number)}`)
}

export function ownerOn(apartment: Apartment, date: LocalDate): string {
  return ruleAt(apartment.owners, date, `owner of apartment ${String(apartment.number)}`).value
    .accountId
}

/** Splits an amount between the accounts that owned the apartment, by the weight of their days. */
export function splitByOwner(
  apartment: Apartment,
  total: number,
  days: readonly DayWeight[],
): Map<string, number> {
  const weights = new Map<string, bigint>()
  for (const { date, weight } of days) {
    const accountId = ownerOn(apartment, date)
    weights.set(accountId, (weights.get(accountId) ?? 0n) + (weight < 0n ? -weight : weight))
  }
  // Without a single weighted day there is nothing to share, whoever owned the apartment.
  return splitExactly(
    total,
    [...weights].map(([key, weight]) => ({ key, weight })),
  )
}

interface MonthlyBase {
  apartment: Apartment
  service: Service
  /** The month whose days, tariffs and owners price the line. */
  month: Month
  /** Units on a given day, in `scale`-ths. */
  unitsOn: (date: LocalDate) => number
  scale: number
  tariffs: Tariffs
}

/**
 * Every day of the month costs tariff × units / days, so a tariff or an owner changed in the
 * middle splits the month by days. The line of the apartment is rounded once.
 */
function priceMonth({ apartment, service, month, unitsOn, scale, tariffs }: MonthlyBase): {
  accountId: string
  amount: number
}[] {
  const days = daysOf(month).map((date) => ({
    date,
    weight: big(valueAt(tariffs[service], date, `tariff ${service}`)) * big(unitsOn(date)),
  }))
  const numerator = days.reduce((sum, day) => sum + day.weight, 0n)
  const total = roundHalfUp(numerator, big(scale) * big(daysInMonth(month)))
  return [...splitByOwner(apartment, total, days)].map(([accountId, amount]) => ({
    accountId,
    amount,
  }))
}

export interface WaterUsage {
  /** Thousandths of m³. */
  quantity: number
  estimated: boolean
  trueUps: readonly { month: Month; quantity: number }[]
}

export interface ApartmentUsage {
  apartment: Apartment
  water: Record<WaterService, WaterUsage>
}

/** Maintenance, water and waste of one apartment. */
export function apartmentCharges(
  month: Month,
  { apartment, water }: ApartmentUsage,
  tariffs: Tariffs,
): ChargeLine[] {
  const lines: ChargeLine[] = []
  const add = (
    service: Service,
    unitsOn: (date: LocalDate) => number,
    scale: number,
    extra: Pick<ChargeLine, 'kind' | 'sourceMonth' | 'estimated'>,
  ): void => {
    const priced = priceMonth({
      apartment,
      service,
      month: extra.sourceMonth,
      unitsOn,
      scale,
      tariffs,
    })
    for (const part of priced) {
      lines.push({ apartmentId: apartment.id, service, ...extra, ...part })
    }
  }
  const own = { kind: 'service', sourceMonth: month, estimated: false } as const
  add('maintenance', (date) => factsOn(apartment, date).area, 100, own)
  for (const service of ['water_cold', 'water_hot'] as const) {
    const usage = water[service]
    add(service, () => usage.quantity, 1000, { ...own, estimated: usage.estimated })
    for (const trueUp of usage.trueUps) {
      if (trueUp.month >= month) throw new DomainError('invalid-input', 'true-up of a later month')
      add(service, () => trueUp.quantity, 1000, {
        kind: 'true-up',
        sourceMonth: trueUp.month,
        estimated: false,
      })
    }
  }
  add('waste', (date) => factsOn(apartment, date).residents, 1, own)
  return lines
}
