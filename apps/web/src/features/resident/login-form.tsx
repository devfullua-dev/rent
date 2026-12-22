'use client'

import { signInSchema } from '@kvartplata/contracts'
import { ActionForm, Select } from '../../components/form.tsx'
import { validate, type FieldErrors } from '../../lib/form.ts'
import { signIn } from './actions.ts'
import { signInInput } from './inputs.ts'

function check(data: FormData): FieldErrors | null {
  const checked = validate(signInSchema, signInInput(data))
  return checked.ok ? null : checked.fields
}

export function LoginForm(props: {
  formName: string
  fieldLabel: string
  submitLabel: string
  options: { value: string; label: string }[]
}) {
  return (
    <ActionForm action={signIn} check={check} label={props.formName} submitLabel={props.submitLabel}>
      <Select name="userId" label={props.fieldLabel} options={props.options} />
    </ActionForm>
  )
}
