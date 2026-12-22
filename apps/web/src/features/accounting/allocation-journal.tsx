import type { Answer } from '../../server/api.ts'
import { ActionForm, TextArea } from '../../components/form.tsx'
import { ui } from '../../server/session.ts'
import { reverseAllocation } from './actions.ts'
import { checkReversal } from './checks.ts'

type Allocation = Answer<'allocations'>['allocations'][number]

/** One page of the journal: entries are never changed, a wrong one gets a reversal. */
export async function AllocationJournal(props: { allocations: Allocation[]; page: number }) {
  const { t, format } = await ui()
  if (props.allocations.length === 0) return <p>{t('common.nothing')}</p>
  return (
    <div className="scroll" role="region" aria-labelledby="allocation-journal" tabIndex={0}>
      <table>
        <caption id="allocation-journal">{t('statements.journalCaption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('statements.reference')}</th>
            <th scope="col">{t('statements.paidOn')}</th>
            <th scope="col">{t('statements.accountColumn')}</th>
            <th scope="col" className="num">
              {t('statements.amountColumn')}
            </th>
            <th scope="col">{t('statements.reversalColumn')}</th>
          </tr>
        </thead>
        <tbody>
          {props.allocations.map((entry) => {
            const names = {
              reference: entry.bankReference,
              account: entry.accountNumber,
              amount: format.money(entry.amount),
            }
            return (
              <tr key={entry.id}>
                <th scope="row">{entry.bankReference}</th>
                <td>{format.date(entry.paidOn)}</td>
                <td>{entry.accountNumber}</td>
                <td className="num">{names.amount}</td>
                <td>
                  {entry.reversesId !== null ? (
                    t('statements.reversal', { reason: entry.reason ?? t('statements.unknown') })
                  ) : entry.reversed ? (
                    t('statements.reversed')
                  ) : (
                    <ActionForm
                      action={reverseAllocation}
                      check={checkReversal}
                      label={t('statements.reverseForm', names)}
                      submitLabel={t('statements.reverse', names)}
                      danger
                    >
                      <input type="hidden" name="allocationId" value={entry.id} />
                      <input type="hidden" name="page" value={props.page} />
                      <TextArea name="reason" label={t('statements.reason')} rows={2} />
                    </ActionForm>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
