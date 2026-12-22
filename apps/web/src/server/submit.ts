import 'server-only'
import { randomUUID } from 'node:crypto'
import type { RouteName } from '@kvartplata/contracts'
import { ROUTES } from '@kvartplata/contracts'
import { updateTag } from 'next/cache'
import { redirect } from 'next/navigation'
import type { z } from 'zod'
import { formValues, validate, type FormState } from '../lib/form.ts'
import type { MessageKey } from '../lib/i18n.ts'
import { call, type Body } from './api.ts'

export interface Submission<Name extends RouteName> {
  route: Name
  params?: Record<string, string>
  /** The request body built from the form; checked by the schema of the route. */
  input?: unknown
  data: FormData
  /** Exactly the cached data this action changes. */
  tags?: string[]
  /** Where the confirmation is shown: a redirect works with and without scripts. */
  to: string
  notice: MessageKey
}

/** Every Server Action that writes goes through here. */
export async function submit<Name extends RouteName>(
  submission: Submission<Name>,
): Promise<FormState> {
  const values = formValues(submission.data)
  const route = ROUTES[submission.route]
  let body: unknown
  if ('body' in route) {
    const checked = validate(route.body as z.ZodType, submission.input)
    if (!checked.ok) {
      return { status: 'error', code: 'validation-failed', fields: checked.fields, values }
    }
    body = checked.data
  }
  const result = await call(submission.route, {
    ...(submission.params && { params: submission.params }),
    ...(body !== undefined && { body: body as Body<Name> }),
  })
  if (!result.ok) {
    if (result.status === 401) redirect('/login')
    return {
      status: 'error',
      code: result.code,
      values,
      ...(result.fields && {
        fields: Object.fromEntries(result.fields.map(({ path, code }) => [path, code])),
      }),
      ...(result.blockers && { blockers: result.blockers }),
      ...(result.lines && { lines: result.lines }),
    }
  }
  for (const tag of submission.tags ?? []) updateTag(tag)
  const separator = submission.to.includes('?') ? '&' : '?'
  redirect(`${submission.to}${separator}notice=${submission.notice}&done=${randomUUID()}`)
}
