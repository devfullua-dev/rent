import { ui } from '../src/server/session.ts'

export default async function NotFound() {
  const { t } = await ui()
  return <h1>{t('error.not-found')}</h1>
}
