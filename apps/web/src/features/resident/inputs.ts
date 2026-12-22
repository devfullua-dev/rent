/** Form → request body: one builder for the browser check and for the Server Action. */
import { text } from '../../lib/form.ts'
import { parseScaled } from '../../lib/numbers.ts'

export function signInInput(data: FormData) {
  return { userId: text(data, 'userId') }
}

/** A form holds one meter; its field names are the paths of the body, so errors land on them. */
export const READING_FIELDS = {
  meterId: 'readings.0.meterId',
  value: 'readings.0.value',
  idempotencyKey: 'readings.0.idempotencyKey',
} as const

export function readingInput(data: FormData) {
  return {
    readings: [
      {
        meterId: text(data, READING_FIELDS.meterId),
        value: parseScaled(text(data, READING_FIELDS.value), 3),
        idempotencyKey: text(data, READING_FIELDS.idempotencyKey),
      },
    ],
  }
}
