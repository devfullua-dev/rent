import { redirect } from 'next/navigation'
import { read } from '../src/server/api.ts'
import { requireUser, ui } from '../src/server/session.ts'

export default async function Home() {
  const user = await requireUser()
  if (user.role === 'owner') redirect('/account')
  if (user.role === 'manager') {
    const { houses } = await read('houses')
    const first = houses[0]
    if (first) redirect(`/manager/${first.id}`)
  } else {
    const { periods } = await read('periods')
    // The oldest open month is the one to work on.
    const month = periods
      .filter((period) => period.status !== 'closed')
      .map((period) => period.month)
      .sort()[0]
    if (month !== undefined) redirect(`/accounting/${month}`)
  }
  const { t } = await ui()
  return <p>{t('common.nothing')}</p>
}
