import { receiptParamsSchema } from '@kvartplata/contracts'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { receiptRows } from '../../../src/lib/receipt-rows.ts'
import { read } from '../../../src/server/api.ts'
import { requireUser, ui } from '../../../src/server/session.ts'

export default async function ReceiptPage(props: {
  params: Promise<{ month: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await requireUser()
  const [{ month }, query] = await Promise.all([props.params, props.searchParams])
  const params = receiptParamsSchema.safeParse({ accountId: query.account, month })
  if (!params.success) notFound()
  const [{ t, format }, receipt] = await Promise.all([
    ui(),
    read('receipt', { params: params.data }),
  ])
  return (
    <article>
      {user.role === 'owner' && (
        <p className="no-print">
          <Link href="/account">{t('receipt.back')}</Link>
        </p>
      )}
      <h1>{t('receipt.title', { month: format.month(receipt.month) })}</h1>
      <dl>
        <dt>{t('receipt.account')}</dt>
        <dd>{receipt.accountNumber}</dd>
        <dt>{t('receipt.owner')}</dt>
        <dd>{receipt.ownerName}</dd>
        <dt>{t('receipt.address')}</dt>
        <dd>
          {t('account.address', { address: receipt.address, apartment: receipt.apartment })}
        </dd>
      </dl>
      {!receipt.closed && <p className="badge">{t('receipt.preliminary')}</p>}
      {receipt.stale && (
        <p role="status">
          {t('receipt.recalculating')}{' '}
          <Link href={`/account/${receipt.month}?account=${receipt.accountId}`}>
            {t('common.refresh')}
          </Link>
        </p>
      )}
      <table>
        <caption>{t('receipt.caption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('receipt.line')}</th>
            <th scope="col" className="num">
              {t('receipt.amount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {receiptRows(t, format, receipt).map((row, index) => (
            // Rows of one stored receipt have no ids and never move.
            <tr key={index}>
              <th scope="row">
                {row.label}
                {row.notes.map((note) => (
                  <small key={note}>
                    <br />
                    {note}
                  </small>
                ))}
              </th>
              <td className="num">{format.money(row.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{t('receipt.total')}</th>
            <td className="num">
              <strong>{format.money(receipt.total)}</strong>
            </td>
          </tr>
        </tfoot>
      </table>
    </article>
  )
}
