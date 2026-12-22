import 'server-only'
import type { Locale, Role, User } from '@kvartplata/contracts'
import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import { formatter, type Format } from '../lib/format.ts'
import { LOCALE_COOKIE, toLocale, translator, type Translate } from '../lib/i18n.ts'
import { call, refuse, sessionToken } from './api.ts'

export const currentUser = cache(async (): Promise<User | null> => {
  if ((await sessionToken()) === undefined) return null
  const result = await call('currentUser')
  if (result.ok) return result.data
  if (result.status === 401) return null
  refuse(result)
})

/** The signed-in user of one of these roles; call it first in every page. */
export async function requireUser(...roles: Role[]): Promise<User> {
  const user = await currentUser()
  if (!user) redirect('/login')
  if (roles.length > 0 && !roles.includes(user.role)) notFound()
  return user
}

export interface Ui {
  locale: Locale
  t: Translate
  format: Format
}

/** The language of the user, or of the cookie before sign-in. */
export const ui = cache(async (): Promise<Ui> => {
  const user = await currentUser()
  const locale = user?.locale ?? toLocale((await cookies()).get(LOCALE_COOKIE)?.value)
  return { locale, t: translator(locale), format: formatter(locale) }
})
