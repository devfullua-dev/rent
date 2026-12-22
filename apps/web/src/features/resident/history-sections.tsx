import type { AccountView } from '@kvartplata/contracts'
import Link from 'next/link'
import type { Answer } from '../../server/api.ts'
import type { Ui } from '../../server/session.ts'
import { DataTable } from './data-table.tsx'

export function ReceiptsSection(props: { ui: Ui; receipts: Answer<'myReceipts'>['receipts'] }) {
  const { t, format } = props.ui
  return (
    <section aria-labelledby="receipts-title">
      <h2 id="receipts-title">{t('account.receipts')}</h2>
      {props.receipts.length === 0 ? (
        <p>{t('common.nothing')}</p>
      ) : (
        <DataTable
          caption={t('account.receipts.caption')}
          columns={[
            { label: t('account.period') },
            { label: t('account.number') },
            { label: t('account.total'), numeric: true },
            { label: t('account.closedAt') },
            { label: t('account.receipt') },
          ]}
        >
          {props.receipts.map((receipt) => {
            const month = format.month(receipt.month)
            return (
              <tr key={`${receipt.accountId}:${receipt.month}`}>
                <th scope="row">{month}</th>
                <td>{receipt.accountNumber}</td>
                <td className="num">{format.money(receipt.total)}</td>
                <td>{format.instant(receipt.closedAt)}</td>
                <td>
                  <Link href={`/account/${receipt.month}?account=${receipt.accountId}`}>
                    {t('account.receipt.open', { month, account: receipt.accountNumber })}
                  </Link>
                </td>
              </tr>
            )
          })}
        </DataTable>
      )}
    </section>
  )
}

export function PaymentsSection(props: {
  ui: Ui
  payments: Answer<'myPayments'>['payments']
  accounts: AccountView[]
}) {
  const { t, format } = props.ui
  const numbers = new Map(props.accounts.map((account) => [account.accountId, account.number]))
  return (
    <section aria-labelledby="payments-title">
      <h2 id="payments-title">{t('account.payments')}</h2>
      {props.payments.length === 0 ? (
        <p>{t('common.nothing')}</p>
      ) : (
        <DataTable
          caption={t('account.payments.caption')}
          columns={[
            { label: t('account.paidOn') },
            { label: t('account.number') },
            { label: t('account.amount'), numeric: true },
            { label: t('account.reference') },
          ]}
        >
          {props.payments.map((payment) => (
            <tr key={payment.id}>
              <th scope="row">{format.date(payment.paidOn)}</th>
              <td>{numbers.get(payment.accountId)}</td>
              <td className="num">{format.money(payment.amount)}</td>
              <td>{payment.reference}</td>
            </tr>
          ))}
        </DataTable>
      )}
    </section>
  )
}
