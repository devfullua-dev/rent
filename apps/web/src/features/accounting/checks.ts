'use client'

import type { FieldErrors } from '../../lib/form.ts'
import { allocationInput, reversalInput, statementFile } from './inputs.ts'

const errorsOf = (checked: { ok: true } | { ok: false; fields: FieldErrors }) =>
  checked.ok ? null : checked.fields

export function checkAllocation(data: FormData): FieldErrors | null {
  return errorsOf(allocationInput(data))
}

export function checkReversal(data: FormData): FieldErrors | null {
  return errorsOf(reversalInput(data))
}

/** The encoding is checked by the action: reading a file takes longer than a submit handler. */
export function checkStatement(data: FormData): FieldErrors | null {
  return errorsOf(statementFile(data))
}
