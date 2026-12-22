import type { AccountView } from '@kvartplata/contracts'
import Link from 'next/link'
import type { Ui } from '../../server/session.ts'
import { DataTable } from './data-table.tsx'

function balanceText({ t, format }: Ui, balance: number): string {
  if (balance > 0) return t('account.debt', { amount: format.money(balance) })
  if (balance < 0) return t('account.advance', { amount: format.money(-balance) })
  return t('account.noDebt')
}

function Draft({ ui, draft }: { ui: Ui; draft: AccountView['draft'] }) {
  const { t, format } = ui
  if (!draft) return t('account.noDraft')
  const month = format.month(draft.month)
  if (draft.stale) {
    return (
      <>
        {t('account.recalculating', { month })} <Link href="/account">{t('common.refresh')}</Link>
      </>
    )
  }
  return t('account.draft', {
    month,
    total: format.money(draft.total),
    penalty: format.money(draft.penalty),
  })
}

export function AccountsSection({ ui, accounts }: { ui: Ui; accounts: AccountView[] }) {
  const { t, format } = ui
  return (
    <section aria-labelledby="accounts-title">
      <h2 id="accounts-title">{t('account.accounts')}</h2>
      {accounts.length === 0 ? (
        <p>{t('common.nothing')}</p>
      ) : (
        <DataTable
          caption={t('account.accounts.caption')}
          columns={[
            { label: t('account.number') },
            { label: t('account.apartment') },
            { label: t('account.balance'), numeric: true },
            { label: t('account.penalty'), numeric: true },
            { label: t('account.billed'), numeric: true },
            { label: t('account.paidSince'), numeric: true },
            { label: t('account.openMonth') },
          ]}
        >
          {accounts.map((account) => (
            <tr key={account.accountId}>
              <th scope="row">{account.number}</th>
              <td>
                {t('account.address', {
                  address: account.address,
                  apartment: account.apartment,
                })}
                {!account.current && <small> {t('account.former')}</small>}
              </td>
              <td className="num">{balanceText(ui, account.balance)}</td>
              <td className="num">
                {account.billed ? format.money(account.billed.penalty) : t('account.noReceipt')}
              </td>
              <td className="num">
                {account.billed
                  ? t('account.billedValue', {
                      month: format.month(account.billed.month),
                      total: format.money(account.billed.total),
                    })
                  : t('account.noReceipt')}
              </td>
              <td className="num">{format.money(account.paidSince)}</td>
              <td>
                <Draft ui={ui} draft={account.draft} />
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </section>
  )
}
