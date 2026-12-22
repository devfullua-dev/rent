'use server'

import { signInSchema } from '@kvartplata/contracts'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { formValues, validate, type FormState } from '../../lib/form.ts'
import { call, SESSION_COOKIE } from '../../server/api.ts'
import { submit } from '../../server/submit.ts'
import { readingInput, signInInput } from './inputs.ts'
import { parseSessionCookie } from './session-cookie.ts'

export async function signIn(_previous: FormState, data: FormData): Promise<FormState> {
  const values = formValues(data)
  const checked = validate(signInSchema, signInInput(data))
  if (!checked.ok) {
    return { status: 'error', code: 'validation-failed', fields: checked.fields, values }
  }
  const result = await call('signIn', { body: checked.data })
  if (!result.ok) return { status: 'error', code: result.code, values }
  const session = parseSessionCookie(result.setCookie, SESSION_COOKIE)
  if (!session) return { status: 'error', code: 'unavailable', values }
  const jar = await cookies()
  jar.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: session.maxAge,
    secure: session.secure,
  })
  redirect('/')
}

export async function sendReading(_previous: FormState, data: FormData): Promise<FormState> {
  return submit({
    route: 'submitReadings',
    input: readingInput(data),
    data,
    to: '/account',
    notice: 'notice.account.reading-sent',
  })
}
