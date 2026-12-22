import { z } from 'zod'
import { localDateSchema, monthSchema } from './dates.ts'
import { kopiykasSchema } from './money.ts'
import { idSchema, instantSchema, keySchema, MAX_INT, textSchema, volumeSchema } from './values.ts'

const houseSchema = z.object({ id: idSchema, number: z.int(), address: z.string() })
export const houseListSchema = z.object({ houses: z.array(houseSchema) })
export const houseParamsSchema = z.object({ houseId: idSchema })

export const houseDetailsSchema = z.object({
  house: houseSchema,
  apartments: z.array(
    z.object({
      id: idSchema,
      number: z.int(),
      entrance: z.int(),
      /** Hundredths of m², as of today. */
      area: z.int(),
      residents: z.int(),
      accounts: z.array(
        z.object({
          accountId: idSchema,
          number: z.string(),
          ownerId: idSchema,
          ownerName: z.string(),
          validFrom: localDateSchema,
        }),
      ),
      meters: z.array(
        z.object({
          meterId: idSchema,
          service: z.string(),
          serial: z.string(),
          removedOn: localDateSchema.nullable(),
        }),
      ),
    }),
  ),
  /** Who can be made the owner of an apartment. */
  owners: z.array(z.object({ id: idSchema, name: z.string() })),
})

export const anomalyListSchema = z.object({
  anomalies: z.array(
    z.object({
      readingId: idSchema,
      apartment: z.int(),
      meterId: idSchema,
      service: z.string(),
      month: monthSchema,
      value: volumeSchema,
      previous: volumeSchema,
      submittedAt: instantSchema,
    }),
  ),
})
export const readingParamsSchema = z.object({ readingId: idSchema })
export const readingDecisionSchema = z.object({ decision: z.enum(['accepted', 'rejected']) })

export const meterParamsSchema = z.object({ meterId: idSchema })
export const replaceMeterSchema = z.object({
  finalValue: volumeSchema,
  serial: textSchema(64),
  initialValue: volumeSchema,
})
export const createdSchema = z.object({ id: idSchema })

export const apartmentParamsSchema = z.object({ apartmentId: idSchema })
/** An individual heat meter; its values are thousandths of Gcal. */
export const installHeatMeterSchema = z.object({
  serial: textSchema(64),
  initialValue: volumeSchema,
})

export const heatListSchema = z.object({
  readings: z.array(
    z.object({
      month: monthSchema,
      consumption: volumeSchema.nullable(),
      closed: z.boolean(),
      /** Kopiykas of the house bill that could not be shared, negative when meters exceed it. */
      undistributed: kopiykasSchema.optional(),
    }),
  ),
})
export const saveHeatSchema = z.object({ month: monthSchema, consumption: volumeSchema })

export const correctionListSchema = z.object({
  corrections: z.array(
    z.object({
      id: idSchema,
      kind: z.string(),
      apartment: z.int().nullable(),
      reason: z.string(),
      details: z.record(z.string(), z.union([z.string(), z.number()])),
      createdAt: instantSchema,
      /** The closed month whose receipts took it into account. */
      appliedMonth: monthSchema.nullable(),
    }),
  ),
})

const why = { reason: textSchema(500), idempotencyKey: keySchema }

export const correctReadingSchema = z.object({
  meterId: idSchema,
  month: monthSchema,
  value: volumeSchema,
  ...why,
})
export const correctFactsSchema = z.object({
  apartmentId: idSchema,
  validFrom: localDateSchema,
  /** Hundredths of m². */
  area: z.int().positive().max(MAX_INT),
  residents: z.int().min(0).max(1000),
  ...why,
})
export const changeOwnerSchema = z.object({
  apartmentId: idSchema,
  ownerId: idSchema,
  accountNumber: z.string().regex(/^\d{4}$/),
  validFrom: localDateSchema,
  ...why,
})
export const moveOwnershipSchema = z.object({
  accountId: idSchema,
  validFrom: localDateSchema,
  ...why,
})
export const correctHeatSchema = z.object({
  houseId: idSchema,
  month: monthSchema,
  consumption: volumeSchema,
  ...why,
})
