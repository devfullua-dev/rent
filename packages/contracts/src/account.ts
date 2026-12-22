import { z } from 'zod'
import { localDateSchema, monthSchema } from './dates.ts'
import { kopiykasSchema } from './money.ts'
import { idSchema, instantSchema, keySchema, volumeSchema } from './values.ts'

/**
 * A line of a receipt as it is answered. Types, services and kinds are open strings, and unknown
 * fields pass through: an older copy must show the lines a newer one wrote.
 */
export const receiptLineSchema = z.looseObject({
  type: z.string(),
  amount: kopiykasSchema,
  month: monthSchema.optional(),
  service: z.string().optional(),
  kind: z.string().optional(),
  sourceMonth: monthSchema.optional(),
  estimated: z.boolean().optional(),
  subject: z.string().optional(),
  references: z.array(z.string()).optional(),
})
export type ReceiptLineView = z.infer<typeof receiptLineSchema>

export const receiptSchema = z.object({
  accountId: idSchema,
  accountNumber: z.string(),
  ownerName: z.string(),
  address: z.string(),
  apartment: z.int(),
  month: monthSchema,
  /** `false`: a preliminary calculation of an open month. */
  closed: z.boolean(),
  /** The data changed after the calculation: the figures are being recalculated. */
  stale: z.boolean(),
  openingDebt: kopiykasSchema,
  payments: kopiykasSchema,
  lines: z.array(receiptLineSchema),
  total: kopiykasSchema,
})
export type ReceiptView = z.infer<typeof receiptSchema>

export const receiptParamsSchema = z.object({ accountId: idSchema, month: monthSchema })

export const accountSchema = z.object({
  accountId: idSchema,
  number: z.string(),
  address: z.string(),
  apartment: z.int(),
  validFrom: localDateSchema,
  /** The user owns the apartment today. */
  current: z.boolean(),
  /** Total of the last closed receipt, or `null` when there is none. */
  billed: z.object({ month: monthSchema, total: kopiykasSchema, penalty: kopiykasSchema }).nullable(),
  /** Money given to the account that no closed receipt has shown yet. */
  paidSince: kopiykasSchema,
  /** `billed.total - paidSince`; negative for money paid in advance. */
  balance: kopiykasSchema,
  /** The stored calculation of the open month, never computed while answering. */
  draft: z
    .object({
      month: monthSchema,
      total: kopiykasSchema,
      penalty: kopiykasSchema,
      stale: z.boolean(),
    })
    .nullable(),
})
export const accountListSchema = z.object({ accounts: z.array(accountSchema) })
export type AccountView = z.infer<typeof accountSchema>

export const myReceiptListSchema = z.object({
  receipts: z.array(
    z.object({
      accountId: idSchema,
      accountNumber: z.string(),
      month: monthSchema,
      total: kopiykasSchema,
      closedAt: instantSchema,
    }),
  ),
})

export const myPaymentListSchema = z.object({
  payments: z.array(
    z.object({
      id: idSchema,
      accountId: idSchema,
      paidOn: localDateSchema,
      /** Negative for a reversal. */
      amount: kopiykasSchema,
      reference: z.string(),
    }),
  ),
})

export const myMetersSchema = z.object({
  window: z.object({
    open: z.boolean(),
    month: monthSchema,
    from: localDateSchema,
    to: localDateSchema,
  }),
  meters: z.array(
    z.object({
      meterId: idSchema,
      accountId: idSchema,
      service: z.string(),
      serial: z.string(),
      /** The last accepted value before the current month, or the initial one. */
      previous: volumeSchema,
      current: z.object({ value: volumeSchema, status: z.string() }).nullable(),
    }),
  ),
})

export const submitReadingsSchema = z.object({
  readings: z
    .array(z.object({ meterId: idSchema, value: volumeSchema, idempotencyKey: keySchema }))
    .min(1)
    .max(20),
})
export const submittedReadingsSchema = z.object({
  readings: z.array(z.object({ id: idSchema, month: monthSchema, status: z.string() })),
})
