'use server'

import { localeSchema } from '@kvartplata/contracts'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { LOCALE_COOKIE } from '../src/lib/i18n.ts'
import { text } from '../src/lib/form.ts'
import { call, SESSION_COOKIE } from '../src/server/api.ts'

export async function changeLocale(data: FormData): Promise<void> {
  const locale = localeSchema.safeParse(text(data, 'locale'))
  if (!locale.success) return
  const jar = await cookies()
  jar.set(LOCALE_COOKIE, locale.data, { httpOnly: true, sameSite: 'lax', path: '/' })
  if (jar.has(SESSION_COOKIE)) await call('setLocale', { body: { locale: locale.data } })
  // Setting the cookie renders the page again; no cached data depends on the language.
}

export async function signOut(): Promise<void> {
  await call('signOut')
  ;(await cookies()).delete(SESSION_COOKIE)
  redirect('/login')
}
