import { ActionForm, Hidden } from '../../components/form.tsx'
import { translateCode } from '../../lib/i18n.ts'
import type { Answer } from '../../server/api.ts'
import { ui } from '../../server/session.ts'
import { decideReading } from './actions.ts'
import { checkDecision } from './checks.ts'

const DECISIONS = [
  { decision: 'accepted', button: 'manager.anomalies.accept' },
  { decision: 'rejected', button: 'manager.anomalies.reject' },
] as const

export async function Anomalies({
  houseId,
  anomalies,
}: {
  houseId: string
  anomalies: Answer<'anomalies'>['anomalies']
}) {
  const { t, format } = await ui()
  const heat = anomalies.some((row) => row.service === 'heat')
  return (
    <section aria-labelledby="anomalies-title">
      <h2 id="anomalies-title">{t('manager.anomalies.title')}</h2>
      {anomalies.length === 0 ? (
        <p>{t('manager.anomalies.none')}</p>
      ) : (
        <div
          className="scroll"
          role="region"
          tabIndex={0}
          aria-label={t('manager.anomalies.caption')}
        >
          <table>
            <caption>{t('manager.anomalies.caption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('manager.anomalies.apartment')}</th>
                <th scope="col">{t('manager.detail.service')}</th>
                <th scope="col">{t('manager.detail.month')}</th>
                <th scope="col" className="num">
                  {t(heat ? 'manager.anomalies.previous-mixed' : 'manager.anomalies.previous')}
                </th>
                <th scope="col" className="num">
                  {t(heat ? 'manager.anomalies.value-mixed' : 'manager.anomalies.value')}
                </th>
                <th scope="col">{t('manager.anomalies.submitted')}</th>
                <th scope="col">{t('manager.anomalies.decision')}</th>
              </tr>
            </thead>
            <tbody>
              {anomalies.map((row) => {
                // The same meter and month may wait twice: value and time tell the rows apart.
                const names = {
                  apartment: row.apartment,
                  service: translateCode(t, 'manager.service', row.service),
                  month: format.month(row.month),
                  value: format.volume(row.value),
                  time: format.instant(row.submittedAt),
                }
                return (
                  <tr key={row.readingId}>
                    <th scope="row">{row.apartment}</th>
                    <td>{names.service}</td>
                    <td>{names.month}</td>
                    <td className="num">{format.volume(row.previous)}</td>
                    <td className="num">{names.value}</td>
                    <td>{names.time}</td>
                    <td>
                      {DECISIONS.map(({ decision, button }) => (
                        <ActionForm
                          key={`${decision}-${row.readingId}`}
                          action={decideReading}
                          check={checkDecision}
                          label={t(row.service === 'heat' ? `${button}-heat` : button, names)}
                          submitLabel={t(row.service === 'heat' ? `${button}-heat` : button, names)}
                          danger={decision === 'rejected'}
                        >
                          <Hidden name="house" value={houseId} />
                          <Hidden name="readingId" value={row.readingId} />
                          <Hidden name="decision" value={decision} />
                        </ActionForm>
                      ))}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
