import type { BillingRules } from './billing-rules.ts'
import { daysOf } from './calendar.ts'
import { apartmentCharges, factsOn } from './charges.ts'
import type { Calculators } from './period.ts'
import { valueAt, type Dated } from './rules.ts'

/**
 * Stage-one charges, with maintenance billed for no less than the minimum area of the day.
 * In them only maintenance depends on the area, so the minimum is applied to the area itself.
 */
export function maintenanceWithMinimum(
  billingRules: readonly Dated<BillingRules>[],
): Calculators['apartment'] {
  return (month, { apartment, water }, tariffs) => {
    const facts = daysOf(month).map((date) => {
      const actual = factsOn(apartment, date)
      const { minMaintenanceArea } = valueAt(billingRules, date, 'billing rules')
      return {
        validFrom: date,
        requiredEngine: 1,
        value: { ...actual, area: Math.max(actual.area, minMaintenanceArea) },
      }
    })
    return apartmentCharges(month, { apartment: { ...apartment, facts }, water }, tariffs)
  }
}
