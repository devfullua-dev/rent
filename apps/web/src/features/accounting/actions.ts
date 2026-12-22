'use server'

import { monthSchema, ROUTES } from '@kvartplata/contracts'
import { formValues, text, type FieldErrors, type FormState } from '../../lib/form.ts'
import { tags } from '../../server/cache.ts'
import { submit } from '../../server/submit.ts'
import { allocationInput, journalPage, reversalInput, statementInput } from './inputs.ts'

const rejected = (data: FormData, fields?: FieldErrors): FormState => ({
  status: 'error',
  code: 'validation-failed',
  values: formValues(data),
  ...(fields && { fields }),
})

export async function calculatePeriod(_: FormState, data: FormData): Promise<FormState> {
  const month = monthSchema.safeParse(text(data, 'month'))
  if (!month.success) return rejected(data)
  return submit({
    route: 'calculatePeriod',
    params: { month: month.data },
    data,
    to: `/accounting/${month.data}`,
    notice: 'notice.calculationRequested',
  })
}

export async function closePeriod(_: FormState, data: FormData): Promise<FormState> {
  const month = monthSchema.safeParse(text(data, 'month'))
  if (!month.success) return rejected(data)
  return submit({
    route: 'closePeriod',
    params: { month: month.data },
    data,
    tags: [tags.receipts],
    to: `/accounting/${month.data}`,
    notice: 'notice.periodClosed',
  })
}

export async function uploadStatement(_: FormState, data: FormData): Promise<FormState> {
  const checked = await statementInput(data)
  if (!checked.ok) return rejected(data, checked.fields)
  return submit({
    route: 'uploadStatement',
    input: checked.body,
    data,
    to: '/accounting/statements',
    notice: 'notice.statementUploaded',
  })
}

export async function allocatePayment(_: FormState, data: FormData): Promise<FormState> {
  const params = ROUTES.allocatePayment.params.safeParse({ paymentId: text(data, 'paymentId') })
  if (!params.success) return rejected(data)
  const checked = allocationInput(data)
  if (!checked.ok) return rejected(data, checked.fields)
  return submit({
    route: 'allocatePayment',
    params: params.data,
    input: checked.body,
    data,
    to: '/accounting/statements',
    notice: 'notice.paymentAllocated',
  })
}

export async function reverseAllocation(_: FormState, data: FormData): Promise<FormState> {
  const params = ROUTES.reverseAllocation.params.safeParse({
    allocationId: text(data, 'allocationId'),
  })
  const page = journalPage(text(data, 'page'))
  if (!params.success || page === null) return rejected(data)
  const checked = reversalInput(data)
  if (!checked.ok) return rejected(data, checked.fields)
  return submit({
    route: 'reverseAllocation',
    params: params.data,
    input: checked.body,
    data,
    to: `/accounting/statements?page=${String(page)}`,
    notice: 'notice.allocationReversed',
  })
}
