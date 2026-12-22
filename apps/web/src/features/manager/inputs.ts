/**
 * Form data → what the schemas check, one builder per form, shared by the browser and the Server
 * Actions. An empty field is `undefined`, so it is refused and never read as zero.
 */
import { text } from '../../lib/form.ts'
import { parseScaled } from '../../lib/numbers.ts'

const filled = (data: FormData, name: string): string | undefined => {
  const value = text(data, name)
  return value.trim() === '' ? undefined : value
}
const volume = (data: FormData, name: string) => parseScaled(text(data, name), 3)

const why = (data: FormData) => ({
  reason: filled(data, 'reason'),
  idempotencyKey: filled(data, 'idempotencyKey'),
})

export const decisionInput = (data: FormData) => ({
  readingId: filled(data, 'readingId'),
  decision: filled(data, 'decision'),
})

export const replaceMeterInput = (data: FormData) => ({
  meterId: filled(data, 'meterId'),
  finalValue: volume(data, 'finalValue'),
  serial: filled(data, 'serial'),
  initialValue: volume(data, 'initialValue'),
})

export const installHeatMeterInput = (data: FormData) => ({
  apartmentId: filled(data, 'apartmentId'),
  serial: filled(data, 'serial'),
  initialValue: volume(data, 'initialValue'),
})

export const saveHeatInput = (data: FormData) => ({
  month: filled(data, 'month'),
  consumption: volume(data, 'consumption'),
})

export const correctReadingInput = (data: FormData) => ({
  meterId: filled(data, 'meterId'),
  month: filled(data, 'month'),
  value: volume(data, 'value'),
  ...why(data),
})

export const correctFactsInput = (data: FormData) => ({
  apartmentId: filled(data, 'apartmentId'),
  validFrom: filled(data, 'validFrom'),
  area: parseScaled(text(data, 'area'), 2),
  residents: parseScaled(text(data, 'residents'), 0),
  ...why(data),
})

export const changeOwnerInput = (data: FormData) => ({
  apartmentId: filled(data, 'apartmentId'),
  ownerId: filled(data, 'ownerId'),
  accountNumber: filled(data, 'accountNumber')?.trim(),
  validFrom: filled(data, 'validFrom'),
  ...why(data),
})

export const moveOwnershipInput = (data: FormData) => ({
  accountId: filled(data, 'accountId'),
  validFrom: filled(data, 'validFrom'),
  ...why(data),
})

export const correctHeatInput = (data: FormData) => ({
  houseId: filled(data, 'house'),
  month: filled(data, 'month'),
  consumption: volume(data, 'consumption'),
  ...why(data),
})
