import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { I18nProvider } from '../src/components/i18n-provider.tsx'
import { currentUser, ui } from '../src/server/session.ts'
import { changeLocale, signOut } from './actions.ts'
import './globals.css'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await ui()
  return { title: t('app.title') }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { locale, t } = await ui()
  const user = await currentUser()
  const other = locale === 'uk' ? 'en' : 'uk'
  return (
    <html lang={locale}>
      <body>
        <header className="site">
          <Link href="/" className="brand">
            {t('app.title')}
          </Link>
          <nav aria-label={t('nav.label')}>
            {user?.role === 'owner' && <Link href="/account">{t('nav.account')}</Link>}
            {user?.role === 'manager' && <Link href="/">{t('nav.house')}</Link>}
            {user?.role === 'accountant' && (
              <>
                <Link href="/">{t('nav.period')}</Link>
                <Link href="/accounting/statements">{t('nav.statements')}</Link>
              </>
            )}
            {user && <Link href="/notifications">{t('nav.notifications')}</Link>}
          </nav>
          <form action={changeLocale}>
            <input type="hidden" name="locale" value={other} />
            <button type="submit" className="link" lang={other}>
              {t('nav.otherLanguage')}
            </button>
          </form>
          {user && (
            <form action={signOut}>
              <span className="who">{user.name}</span>
              <button type="submit" className="link">
                {t('auth.signOut')}
              </button>
            </form>
          )}
        </header>
        <I18nProvider locale={locale}>
          <main>{children}</main>
        </I18nProvider>
      </body>
    </html>
  )
}
