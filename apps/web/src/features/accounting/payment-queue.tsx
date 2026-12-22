import { randomUUID } from 'node:crypto'
import type { Answer } from '../../server/api.ts'
import { ActionForm, Field, Hidden, Select } from '../../components/form.tsx'
import { ui } from '../../server/session.ts'
import { allocatePayment } from './actions.ts'
import { checkAllocation } from './checks.ts'
import { PART_ROWS, partField } from './inputs.ts'

type Queue = Answer<'unallocatedPayments'>

/** Payments nobody could be found for: each is given to one account or split between several. */
export async function PaymentQueue({ payments, accounts }: Queue) {
  const { t, format } = await ui()
  if (payments.length === 0) return <p>{t('statements.queueEmpty')}</p>
  const options = [
    { value: '', label: t('statements.noAccount') },
    ...accounts.map((account) => ({
      value: account.id,
      label: t('statements.accountOption', {
        number: account.number,
        owner: account.ownerName,
        address: account.address,
        apartment: account.apartment,
      }),
    })),
  ]
  return payments.map((payment) => {
    const reference = payment.bankReference
    return (
      <article key={payment.id} className="card" aria-labelledby={`payment-${payment.id}`}>
        <h3 id={`payment-${payment.id}`}>{t('statements.payment', { reference })}</h3>
        <dl>
          <dt>{t('statements.paidOn')}</dt>
          <dd>{format.date(payment.paidOn)}</dd>
          <dt>{t('statements.purpose')}</dt>
          <dd>{payment.purpose}</dd>
          <dt>{t('statements.rest')}</dt>
          <dd>{format.money(payment.rest)}</dd>
        </dl>
        <ActionForm
          action={allocatePayment}
          check={checkAllocation}
          label={t('statements.allocateForm', { reference })}
          submitLabel={t('statements.allocate', { reference })}
        >
          <input type="hidden" name="paymentId" value={payment.id} />
          {/* Not kept after an error: the next attempt has to match what is left now. */}
          <input type="hidden" name="rest" value={payment.rest} />
          <Hidden name="idempotencyKey" value={randomUUID()} />
          {Array.from({ length: PART_ROWS }, (_, row) => (
            <div key={row}>
              <Select
                name={partField(row, 'accountId')}
                label={t('statements.account', { row: row + 1 })}
                options={options}
              />
              <Field
                name={partField(row, 'amount')}
                label={t('statements.amount', { row: row + 1 })}
                inputMode="decimal"
                autoComplete="off"
              />
            </div>
          ))}
        </ActionForm>
      </article>
    )
  })
}
