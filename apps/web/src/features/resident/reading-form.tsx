'use client'

import { submitReadingsSchema } from '@kvartplata/contracts'
import { ActionForm, Field, Hidden } from '../../components/form.tsx'
import { validate, type FieldErrors } from '../../lib/form.ts'
import { sendReading } from './actions.ts'
import { READING_FIELDS, readingInput } from './inputs.ts'

function check(data: FormData): FieldErrors | null {
  const checked = validate(submitReadingsSchema, readingInput(data))
  return checked.ok ? null : checked.fields
}

export function ReadingForm(props: {
  meterId: string
  idempotencyKey: string
  formName: string
  fieldLabel: string
  submitLabel: string
}) {
  return (
    <ActionForm
      action={sendReading}
      check={check}
      label={props.formName}
      submitLabel={props.submitLabel}
    >
      <Hidden name={READING_FIELDS.meterId} value={props.meterId} />
      <Hidden name={READING_FIELDS.idempotencyKey} value={props.idempotencyKey} />
      <Field
        name={READING_FIELDS.value}
        label={props.fieldLabel}
        inputMode="decimal"
        autoComplete="off"
      />
    </ActionForm>
  )
}
