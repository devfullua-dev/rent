import { monthOf } from '@kvartplata/domain'
import type { corrections } from '../schema/index.ts'

type Correction = typeof corrections.$inferSelect

/** Whether a correction can have changed this line of a closed month. */
export function causes(
  correction: Correction,
  line: { subject: string; month: string },
  place: { apartment: string | undefined; house: string | undefined },
): boolean {
  const details = correction.details as Record<string, string>
  const service = line.subject.split(':')[0] ?? ''
  const own = correction.apartmentId === place.apartment
  const { month = '', validFrom = '', previousFrom = validFrom } = details
  const since = (date: string): boolean => line.month >= monthOf(date)
  switch (correction.kind) {
    case 'reading':
      // An individual heat meter changes what is left of the house bill for every apartment.
      if (details.service === 'heat') {
        const after = details.since === undefined || line.month > details.since
        return correction.houseId === place.house && service === 'heat' && after
      }
      // A changed reading shifts the consumption of its month and of the later ones.
      return own && service === details.service && line.month >= month
    case 'heat':
      return correction.houseId === place.house && service === 'heat' && line.month === month
    case 'facts':
      // Areas share the heat bill, so a new area changes the heat of the whole house.
      return (
        since(validFrom) &&
        (service === 'heat'
          ? correction.houseId === place.house
          : own && (service === 'maintenance' || service === 'waste'))
      )
    default:
      return own && since(validFrom < previousFrom ? validFrom : previousFrom)
  }
}
