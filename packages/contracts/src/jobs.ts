import { z } from 'zod'
import { monthSchema } from './dates.ts'

const requestId = z.string().min(1)

/** Catalog of background jobs: names and payloads, checked on enqueue and on execution. */
export const JOB_CATALOG = {
  'statement.parse': z.object({ requestId, statementId: z.uuid() }),
  'period.calculate': z.object({ requestId, month: monthSchema }),
  'reminder.tick': z.object({ requestId }),
} as const

export type JobName = keyof typeof JOB_CATALOG
export type JobPayload<Name extends JobName> = z.infer<(typeof JOB_CATALOG)[Name]>
