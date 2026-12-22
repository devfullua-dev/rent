import { Notice } from '../../src/components/notice.tsx'
import { AccountsSection } from '../../src/features/resident/accounts-section.tsx'
import {
  PaymentsSection,
  ReceiptsSection,
} from '../../src/features/resident/history-sections.tsx'
import { MetersSection } from '../../src/features/resident/meters-section.tsx'
import { read } from '../../src/server/api.ts'
import { readCached, tags } from '../../src/server/cache.ts'
import { requireUser, ui } from '../../src/server/session.ts'

export default async function AccountPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireUser('owner')
  const [words, query, { accounts }, meters, { receipts }, { payments }] = await Promise.all([
    ui(),
    props.searchParams,
    read('myAccounts'),
    read('myMeters'),
    readCached('myReceipts', [tags.receipts]),
    read('myPayments'),
  ])
  return (
    <>
      <h1>{words.t('account.title')}</h1>
      <Notice code={query.notice} />
      <AccountsSection ui={words} accounts={accounts} />
      <MetersSection ui={words} answer={meters} accounts={accounts} />
      <ReceiptsSection ui={words} receipts={receipts} />
      <PaymentsSection ui={words} payments={payments} accounts={accounts} />
    </>
  )
}
