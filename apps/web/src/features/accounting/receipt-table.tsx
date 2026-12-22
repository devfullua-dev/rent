import type { ReceiptView } from '@kvartplata/contracts'
import { ui } from '../../server/session.ts'
import { receiptRows } from '../../lib/receipt-rows.ts'

/** One receipt with its breakdown, from the opening debt to the sum to pay. */
export async function ReceiptTable({ receipt }: { receipt: ReceiptView }) {
  const { t, format } = await ui()
  return (
    <table>
      <caption>
        {t('period.receiptCaption', {
          account: receipt.accountNumber,
          owner: receipt.ownerName,
          address: receipt.address,
          apartment: receipt.apartment,
        })}
      </caption>
      <thead>
        <tr>
          <th scope="col">{t('period.lineColumn')}</th>
          <th scope="col" className="num">
            {t('period.amountColumn')}
          </th>
        </tr>
      </thead>
      <tbody>
        {receiptRows(t, format, receipt).map((row, index) => (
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
          <th scope="row">{t('period.total')}</th>
          <td className="num">{format.money(receipt.total)}</td>
        </tr>
      </tfoot>
    </table>
  )
}
