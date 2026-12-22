import Link from 'next/link'
import { DataTable } from '../../src/features/resident/data-table.tsx'
import { notificationView } from '../../src/features/resident/notification-view.ts'
import { read } from '../../src/server/api.ts'
import { requireUser, ui } from '../../src/server/session.ts'

export default async function NotificationsPage() {
  const user = await requireUser()
  const [{ t, format }, { notifications }, { accounts }] = await Promise.all([
    ui(),
    read('notifications'),
    // Account numbers are the owner's own; other roles are not allowed to ask.
    user.role === 'owner' ? read('myAccounts') : { accounts: [] },
  ])
  const numbers = new Map(accounts.map((account) => [account.accountId, account.number]))
  return (
    <>
      <h1>{t('notifications.title')}</h1>
      {notifications.length === 0 ? (
        <p>{t('common.nothing')}</p>
      ) : (
        <DataTable
          caption={t('notifications.caption')}
          columns={[{ label: t('notifications.date') }, { label: t('notifications.message') }]}
        >
          {notifications.map((item) => {
            const view = notificationView(t, format, item.kind, item.data, numbers)
            return (
              <tr key={item.id}>
                <th scope="row">{format.instant(item.createdAt)}</th>
                <td>{view.href === null ? view.text : <Link href={view.href}>{view.text}</Link>}</td>
              </tr>
            )
          })}
        </DataTable>
      )}
    </>
  )
}
