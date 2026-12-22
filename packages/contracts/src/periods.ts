import { z } from 'zod'
import { receiptSchema } from './account.ts'
import { monthSchema } from './dates.ts'
import { instantSchema } from './values.ts'

export const periodParamsSchema = z.object({ month: monthSchema })

export const periodSchema = z.object({
  month: monthSchema,
  status: z.string(),
  closedAt: instantSchema.nullable(),
  draft: z.object({ calculatedAt: instantSchema, stale: z.boolean() }).nullable(),
  /** The last requested calculation while it is waiting, or why it failed. */
  calculation: z.object({ status: z.string(), error: z.string().nullable() }).nullable(),
})
export type PeriodView = z.infer<typeof periodSchema>
export const periodListSchema = z.object({ periods: z.array(periodSchema) })

export const periodDetailsSchema = z.object({
  period: periodSchema,
  /** Empty when the period can be closed, and for a closed one. */
  blockers: z.array(z.string()),
  receipts: z.array(receiptSchema),
})

export const calculationQueuedSchema = z.object({ status: z.literal('queued') })
