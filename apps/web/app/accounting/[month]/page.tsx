import { monthSchema } from '@kvartplata/contracts'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Notice } from '../../../src/components/notice.tsx'
import { PeriodState, Readiness } from '../../../src/features/accounting/period-state.tsx'
import { ReceiptTable } from '../../../src/features/accounting/receipt-table.tsx'
import { read } from '../../../src/server/api.ts'
import { requireUser, ui } from '../../../src/server/session.ts'

export default async function PeriodPage(props: {
  params: Promise<{ month: string }>
  searchParams: Promise<{ notice?: string | string[] }>
}) {
  await requireUser('accountant')
  const parsed = monthSchema.safeParse((await props.params).month)
  if (!parsed.success) notFound()
  const month = parsed.data
  // Both are changed by the worker: read live.
  const [{ periods }, { period, blockers, receipts }] = await Promise.all([
    read('periods'),
    read('period', { params: { month } }),
  ])
  const { t, format } = await ui()
  const open = period.status === 'open'
  return (
    <>
      <h1>{t('period.title', { month: format.month(month) })}</h1>
      <Notice code={(await props.searchParams).notice} />
      <nav aria-label={t('period.months')}>
        <ul>
          {periods.map((other) => (
            <li key={other.month}>
              <Link
                href={`/accounting/${other.month}`}
                aria-current={other.month === month ? 'page' : undefined}
              >
                {format.month(other.month)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <PeriodState period={period} />
      {open && <Readiness month={month} blockers={blockers} />}
      <section aria-labelledby="period-receipts">
        <h2 id="period-receipts">{t('period.receipts')}</h2>
        {receipts.length === 0 ? (
          <p>{t('common.nothing')}</p>
        ) : (
          <>
            {open && <p>{t('period.preliminary')}</p>}
            <p>
              <a href={`/accounting/${month}/csv`}>{t('period.downloadCsv')}</a>
            </p>
            {receipts.map((receipt) => (
              <ReceiptTable key={receipt.accountId} receipt={receipt} />
            ))}
          </>
        )}
      </section>
    </>
  )
}
