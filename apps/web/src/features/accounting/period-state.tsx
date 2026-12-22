import type { PeriodView } from '@kvartplata/contracts'
import { ActionForm, Hidden } from '../../components/form.tsx'
import { translateCode } from '../../lib/i18n.ts'
import { ui } from '../../server/session.ts'
import { calculatePeriod, closePeriod } from './actions.ts'

/** Status of a period and of the calculation asked for, with the button that asks for one. */
export async function PeriodState({ period }: { period: PeriodView }) {
  const { t, format } = await ui()
  const { month, draft, calculation } = period
  return (
    <section aria-labelledby="period-state">
      <h2 id="period-state">{t('period.state')}</h2>
      <p>
        <span className="badge">{translateCode(t, 'period.status', period.status)}</span>
      </p>
      {period.closedAt !== null && (
        <p>{t('period.closedAt', { at: format.instant(period.closedAt) })}</p>
      )}
      {draft && <p>{t('period.calculatedAt', { at: format.instant(draft.calculatedAt) })}</p>}
      {draft?.stale === true && <p className="alert">{t('period.stale')}</p>}
      {calculation && (
        <div role="status">
          <p>{translateCode(t, 'period.calculation', calculation.status)}</p>
          {calculation.error !== null && <p>{translateCode(t, 'reason', calculation.error)}</p>}
        </div>
      )}
      {calculation?.status === 'queued' && (
        <p>
          <a href={`/accounting/${month}`}>{t('common.refresh')}</a>
        </p>
      )}
      {period.status === 'open' && (
        <ActionForm
          action={calculatePeriod}
          label={t('period.calculateForm')}
          submitLabel={t('period.calculate')}
        >
          <Hidden name="month" value={month} />
        </ActionForm>
      )}
    </section>
  )
}

/** What keeps an open period from being closed, or the button that closes it. */
export async function Readiness({ month, blockers }: { month: string; blockers: string[] }) {
  const { t, format } = await ui()
  return (
    <section aria-labelledby="period-readiness">
      <h2 id="period-readiness">{t('period.readiness')}</h2>
      {blockers.length > 0 ? (
        <>
          <p>{t('period.blocked')}</p>
          <ul>
            {blockers.map((blocker) => (
              <li key={blocker}>{translateCode(t, 'blocker', blocker)}</li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p>{t('period.ready')}</p>
          <ActionForm
            action={closePeriod}
            label={t('period.closeForm', { month: format.month(month) })}
            submitLabel={t('period.close')}
            danger
          >
            <Hidden name="month" value={month} />
          </ActionForm>
        </>
      )}
    </section>
  )
}
