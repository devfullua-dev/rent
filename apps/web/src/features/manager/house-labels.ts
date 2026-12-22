/** Names of the apartments, meters and accounts of a house, as the lists and selects show them. */
import { translateCode, type Translate } from '../../lib/i18n.ts'
import type { Format } from '../../lib/format.ts'
import type { Answer } from '../../server/api.ts'

export type House = Answer<'house'>
export interface Option {
  value: string
  label: string
}

/** Nothing is chosen for the user. */
export const choose = (t: Translate, options: Option[]): Option[] => [
  { value: '', label: t('manager.choose') },
  ...options,
]

export function apartmentOptions({ apartments }: House, t: Translate): Option[] {
  return apartments.map(({ id, number }) => ({
    value: id,
    label: t('manager.apartment', { number }),
  }))
}

export function meterOptions(
  { apartments }: House,
  t: Translate,
  format: Format,
  installedOnly = false,
): Option[] {
  return apartments.flatMap(({ number, meters }) =>
    meters
      .filter((meter) => !installedOnly || meter.removedOn === null)
      .map((meter) => {
        const label = t('manager.meter', {
          number,
          service: translateCode(t, 'manager.service', meter.service),
          serial: meter.serial,
        })
        const removed =
          meter.removedOn === null
            ? ''
            : ` (${t('manager.meter.removed', { date: format.date(meter.removedOn) })})`
        return { value: meter.meterId, label: `${label}${removed}` }
      }),
  )
}

export function accountOptions({ apartments }: House, t: Translate, format: Format): Option[] {
  return apartments.flatMap(({ number, accounts }) =>
    accounts.map((account) => ({
      value: account.accountId,
      label: t('manager.account', {
        number,
        account: account.number,
        owner: account.ownerName,
        date: format.date(account.validFrom),
      }),
    })),
  )
}
