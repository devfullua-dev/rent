import type { z } from 'zod'

/** Field name → code of what is wrong; the name is the path in the request body. */
export type FieldErrors = Record<string, string>

export interface FormState {
  status: 'idle' | 'error'
  /** `type` of the problem without its prefix, or `unavailable`. */
  code?: string
  fields?: FieldErrors
  /** What was typed, so a rejected form is shown filled, with and without scripts. */
  values?: Record<string, string>
  blockers?: string[]
  lines?: { line: number; reason: string }[]
}

export const IDLE: FormState = { status: 'idle' }

export type FormAction = (previous: FormState, data: FormData) => Promise<FormState>

/** A text field of a form; files and absent fields are empty. */
export function text(data: FormData, name: string): string {
  const value = data.get(name)
  return typeof value === 'string' ? value : ''
}

export function formValues(data: FormData): Record<string, string> {
  return Object.fromEntries(
    [...data.entries()].flatMap(([name, value]) =>
      typeof value === 'string' && !name.startsWith('$') ? [[name, value]] : [],
    ),
  )
}

/** The one check of a form, run in the browser and again in the Server Action. */
export function validate<Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
): { ok: true; data: z.output<Schema> } | { ok: false; fields: FieldErrors } {
  const parsed = schema.safeParse(input)
  if (parsed.success) return { ok: true, data: parsed.data }
  return {
    ok: false,
    fields: Object.fromEntries(
      parsed.error.issues.map((issue) => [issue.path.join('.'), issue.code]),
    ),
  }
}
