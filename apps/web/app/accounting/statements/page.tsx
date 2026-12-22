import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, Field } from '../../../src/components/form.tsx'
import { Notice } from '../../../src/components/notice.tsx'
import { uploadStatement } from '../../../src/features/accounting/actions.ts'
import { AllocationJournal } from '../../../src/features/accounting/allocation-journal.tsx'
import { checkStatement } from '../../../src/features/accounting/checks.ts'
import { journalPage } from '../../../src/features/accounting/inputs.ts'
import { PaymentQueue } from '../../../src/features/accounting/payment-queue.tsx'
import { StatementList } from '../../../src/features/accounting/statement-list.tsx'
import { read } from '../../../src/server/api.ts'
import { requireUser, ui } from '../../../src/server/session.ts'

/** Each entry carries a form, so the journal is shown in pages. */
const PAGE_SIZE = 50

export default async function StatementsPage(props: {
  searchParams: Promise<{ notice?: string | string[]; page?: string | string[] }>
}) {
  await requireUser('accountant')
  const query = await props.searchParams
  const page = journalPage(query.page)
  if (page === null) notFound()
  // All three are changed by the worker: read live.
  const [{ statements }, queue, { allocations }] = await Promise.all([
    read('statements'),
    read('unallocatedPayments'),
    read('allocations'),
  ])
  const pages = Math.max(1, Math.ceil(allocations.length / PAGE_SIZE))
  if (page > pages) notFound()
  const { t } = await ui()
  return (
    <>
      <h1>{t('statements.title')}</h1>
      <Notice code={query.notice} />
      <section aria-labelledby="statement-upload">
        <h2 id="statement-upload">{t('statements.upload')}</h2>
        <ActionForm
          action={uploadStatement}
          check={checkStatement}
          label={t('statements.upload')}
          submitLabel={t('statements.submit')}
        >
          <Field
            name="content"
            type="file"
            accept=".csv,text/csv"
            label={t('statements.file')}
            hint={t('statements.fileHint')}
          />
        </ActionForm>
      </section>
      <section aria-labelledby="statement-results">
        <h2 id="statement-results">{t('statements.results')}</h2>
        {statements.some((statement) => statement.status === 'pending') && (
          <p role="status">
            {t('statements.pending')} <a href="/accounting/statements">{t('common.refresh')}</a>
          </p>
        )}
        <StatementList statements={statements} />
      </section>
      <section aria-labelledby="payment-queue">
        <h2 id="payment-queue">{t('statements.queue')}</h2>
        <PaymentQueue payments={queue.payments} accounts={queue.accounts} />
      </section>
      <section aria-labelledby="journal">
        <h2 id="journal">{t('statements.journal')}</h2>
        <AllocationJournal
          allocations={allocations.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
          page={page}
        />
        {pages > 1 && (
          <nav aria-label={t('statements.pages')}>
            <p>{t('statements.page', { page, pages })}</p>
            {page > 1 && (
              <Link href={`/accounting/statements?page=${String(page - 1)}`}>
                {t('statements.newer')}
              </Link>
            )}{' '}
            {page < pages && (
              <Link href={`/accounting/statements?page=${String(page + 1)}`}>
                {t('statements.older')}
              </Link>
            )}
          </nav>
        )}
      </section>
    </>
  )
}
