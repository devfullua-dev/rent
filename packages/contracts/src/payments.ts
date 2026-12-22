import { z } from 'zod'
import { localDateSchema } from './dates.ts'
import { kopiykasSchema } from './money.ts'
import { idSchema, instantSchema, keySchema, textSchema } from './values.ts'

/** 4 MiB of request body holds any statement of the allowed number of rows. */
export const BODY_LIMIT_BYTES = 4 * 1024 * 1024

export const uploadStatementSchema = z.object({
  content: z
    .string()
    .min(1)
    .refine((value) => !value.includes('\u0000')),
})

export const statementSchema = z.object({
  id: idSchema,
  uploadedAt: instantSchema,
  /** `pending`, `processed` or `failed`. */
  status: z.string(),
  rows: z.int(),
  added: z.int().nullable(),
  duplicates: z.int().nullable(),
  unrecognised: z.int().nullable(),
  errors: z.array(z.object({ line: z.int().positive(), reason: z.string() })),
})
export type StatementView = z.infer<typeof statementSchema>
export const statementListSchema = z.object({ statements: z.array(statementSchema) })
export const statementParamsSchema = z.object({ statementId: idSchema })

export const unallocatedListSchema = z.object({
  payments: z.array(
    z.object({
      id: idSchema,
      bankReference: z.string(),
      paidOn: localDateSchema,
      purpose: z.string(),
      rest: kopiykasSchema,
    }),
  ),
  accounts: z.array(
    z.object({
      id: idSchema,
      number: z.string(),
      ownerName: z.string(),
      address: z.string(),
      apartment: z.int(),
    }),
  ),
})

export const allocationListSchema = z.object({
  allocations: z.array(
    z.object({
      id: idSchema,
      paymentId: idSchema,
      bankReference: z.string(),
      paidOn: localDateSchema,
      accountNumber: z.string(),
      amount: kopiykasSchema,
      reversesId: idSchema.nullable(),
      reversed: z.boolean(),
      reason: z.string().nullable(),
    }),
  ),
})

export const paymentParamsSchema = z.object({ paymentId: idSchema })
export const allocateSchema = z.object({
  parts: z
    .array(z.object({ accountId: idSchema, amount: z.int().positive() }))
    .min(1)
    .max(100),
  idempotencyKey: keySchema,
})
export const allocationParamsSchema = z.object({ allocationId: idSchema })
export const reverseSchema = z.object({ reason: textSchema(500) })

export const notificationListSchema = z.object({
  notifications: z.array(
    z.object({
      id: idSchema,
      kind: z.string(),
      data: z.record(z.string(), z.union([z.string(), z.number()])),
      createdAt: instantSchema,
    }),
  ),
})

export const setClockSchema = z.object({ now: instantSchema })
