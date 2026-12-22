import 'server-only'
import { randomUUID } from 'node:crypto'
import type { AccountView } from '@kvartplata/contracts'
import type { Answer } from '../../server/api.ts'
import type { Ui } from '../../server/session.ts'
import { DataTable } from './data-table.tsx'
import { named } from '../../lib/named.ts'
import { ReadingForm } from './reading-form.tsx'

export function MetersSection(props: {
  ui: Ui
  answer: Answer<'myMeters'>
  accounts: AccountView[]
}) {
  const { t, format } = props.ui
  const { window: period, meters } = props.answer
  const numbers = new Map(props.accounts.map((account) => [account.accountId, account.number]))
  const dates = { from: format.date(period.from), to: format.date(period.to) }
  const heat = meters.some((meter) => meter.service === 'heat')
  return (
    <section aria-labelledby="readings-title">
      <h2 id="readings-title">{t('account.readings')}</h2>
      <p>{t(period.open ? 'account.readings.open' : 'account.readings.closed', dates)}</p>
      {meters.length === 0 ? (
        <p>{t('account.readings.noMeters')}</p>
      ) : (
        <DataTable
          caption={t('account.meters.caption', { month: format.month(period.month) })}
          columns={[
            { label: t('account.meter') },
            { label: t('account.number') },
            { label: t(heat ? 'account.meter.previous-mixed' : 'account.meter.previous'), numeric: true },
            { label: t(heat ? 'account.meter.current-mixed' : 'account.meter.current'), numeric: true },
            { label: t('account.meter.status') },
          ]}
        >
          {meters.map((meter) => (
            <tr key={meter.meterId}>
              <th scope="row">
                {t('account.meter.name', {
                  service: named(t, 'receipt.service', meter.service),
                  serial: meter.serial,
                })}
              </th>
              <td>{numbers.get(meter.accountId)}</td>
              <td className="num">{format.volume(meter.previous)}</td>
              <td className="num">
                {meter.current ? format.volume(meter.current.value) : t('account.meter.none')}
              </td>
              <td>
                {meter.current
                  ? named(t, 'account.status', meter.current.status)
                  : t('account.meter.none')}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      {period.open &&
        meters.map((meter) => {
          const values = {
            service: named(t, 'receipt.service', meter.service),
            serial: meter.serial,
          }
          return (
            // The key survives a refused attempt and changes once a new value is stored: the
            // idempotency key must not be part of it, or the errors would be lost without scripts.
            <ReadingForm
              key={`${meter.meterId}:${String(meter.current?.value ?? '')}`}
              meterId={meter.meterId}
              idempotencyKey={randomUUID()}
              formName={t('account.reading.form', values)}
              fieldLabel={t(
                meter.service === 'heat' ? 'account.reading.value-heat' : 'account.reading.value',
                values,
              )}
              submitLabel={t('account.reading.send')}
            />
          )
        })}
    </section>
  )
}
