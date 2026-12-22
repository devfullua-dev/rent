/** The recorded values of a correction as labelled, formatted text. */
import { localDateSchema, monthSchema } from '@kvartplata/contracts'
import type { Format } from '../../lib/format.ts'
import { translateCode, type MessageKey, type Translate } from '../../lib/i18n.ts'

export interface Names {
  serials: ReadonlyMap<string, string>
  owners: ReadonlyMap<string, string>
  accounts: ReadonlyMap<string, string>
}

type Value = string | number
type Show = (value: Value, context: { t: Translate; format: Format; names: Names }) => string | null

const whole = (show: (value: number, format: Format) => string): Show => {
  return (value, { format }) => (Number.isSafeInteger(value) ? show(Number(value), format) : null)
}
const date: Show = (value, { format }) =>
  localDateSchema.safeParse(value).success ? format.date(String(value)) : null
const named =
  (pick: (names: Names) => ReadonlyMap<string, string>): Show =>
  (value, { names }) =>
    pick(names).get(String(value)) ?? null

/** In the order they are shown. */
const DETAILS: [key: string, label: MessageKey, show: Show][] = [
  ['meterId', 'manager.detail.meter', named((names) => names.serials)],
  [
    'service',
    'manager.detail.service',
    (v, { t }) => translateCode(t, 'manager.service', String(v)),
  ],
  [
    'month',
    'manager.detail.month',
    (v, { format }) => (monthSchema.safeParse(v).success ? format.month(String(v)) : null),
  ],
  ['value', 'manager.detail.value', whole((v, format) => format.volume(v))],
  ['consumption', 'manager.detail.consumption', whole((v, format) => format.volume(v))],
  ['area', 'manager.detail.area', whole((v, format) => format.area(v))],
  ['residents', 'manager.detail.residents', whole(String)],
  ['ownerId', 'manager.detail.owner', named((names) => names.owners)],
  ['accountNumber', 'manager.detail.account', (v) => String(v)],
  ['accountId', 'manager.detail.account', named((names) => names.accounts)],
  ['previousFrom', 'manager.detail.previous-from', date],
  ['validFrom', 'manager.detail.valid-from', date],
]

/** A value that cannot be resolved or formatted is shown as recorded, never dropped. */
export function correctionDetails(
  details: Record<string, Value>,
  context: { t: Translate; format: Format; names: Names },
): { key: string; label: string; value: string }[] {
  return DETAILS.flatMap(([key, label, show]) => {
    const value = details[key]
    if (value === undefined) return []
    return [{ key, label: context.t(label), value: show(value, context) ?? String(value) }]
  })
}
