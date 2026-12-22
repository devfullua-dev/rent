import { z } from 'zod'

/** Catalog of every problem the API may answer with (RFC 9457). */
export const ERROR_CATALOG = {
  'validation-failed': { status: 400, title: 'Request validation failed' },
  'unauthenticated': { status: 401, title: 'Session is missing or expired' },
  'forbidden': { status: 403, title: 'Access denied' },
  'not-found': { status: 404, title: 'Resource not found' },
  'conflict': { status: 409, title: 'Conflicting state' },
  'window-closed': { status: 409, title: 'Readings are not accepted today' },
  'period-not-ready': { status: 409, title: 'The period cannot be closed yet' },
  'reading-below-previous': { status: 422, title: 'The reading is lower than the previous one' },
  'payload-too-large': { status: 413, title: 'Request is too large' },
  'statement-invalid': { status: 422, title: 'Bank statement cannot be parsed' },
  'internal': { status: 500, title: 'Unexpected error' },
} as const

export type ErrorCode = keyof typeof ERROR_CATALOG

export const PROBLEM_CONTENT_TYPE = 'application/problem+json'

export function problemType(code: ErrorCode): string {
  return `urn:kvartplata:problem:${code}`
}

const problemTypes = (Object.keys(ERROR_CATALOG) as ErrorCode[]).map(problemType)

export const problemSchema = z.object({
  type: z.enum(problemTypes),
  title: z.string(),
  status: z.int().min(400).max(599),
  requestId: z.string().min(1),
  /** Field errors of a rejected form. */
  fields: z.array(z.object({ path: z.string(), code: z.string() })).optional(),
  /** What keeps a period from being closed. */
  blockers: z.array(z.string()).optional(),
  /** Statement parsing errors, one per rejected line. */
  lines: z.array(z.object({ line: z.int().positive(), reason: z.string() })).optional(),
})
export type Problem = z.infer<typeof problemSchema>
