import { ActionForm, Field, Hidden, Select } from '../../components/form.tsx'
import type { Answer } from '../../server/api.ts'
import { ui } from '../../server/session.ts'
import { saveHeat } from './actions.ts'
import { checkSaveHeat } from './checks.ts'
import { choose } from './house-labels.ts'

export async function Heat({
  houseId,
  readings,
}: {
  houseId: string
  readings: Answer<'heatReadings'>['readings']
}) {
  const { t, format } = await ui()
  const open = readings.filter((reading) => !reading.closed)
  const save = t('manager.heat.form')
  const unshared = readings.some((reading) => reading.undistributed !== undefined)
  return (
    <section aria-labelledby="heat-title">
      <h2 id="heat-title">{t('manager.heat.title')}</h2>
      {open.length === 0 ? (
        <p>{t('manager.heat.no-open')}</p>
      ) : (
        <ActionForm
          action={saveHeat}
          check={checkSaveHeat}
          label={save}
          submitLabel={t('manager.heat.submit')}
        >
          <Hidden name="house" value={houseId} />
          <Select
            name="month"
            label={t('manager.heat.open-month')}
            options={choose(
              t,
              open.map(({ month }) => ({ value: month, label: format.month(month) })),
            )}
          />
          <Field name="consumption" label={t('manager.heat.consumption')} inputMode="decimal" />
        </ActionForm>
      )}
      <table>
        <caption>{t('manager.heat.caption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('manager.detail.month')}</th>
            <th scope="col" className="num">
              {t('manager.heat.column')}
            </th>
            <th scope="col">{t('manager.heat.status')}</th>
            {unshared && (
              <th scope="col" className="num">
                {t('manager.heat.undistributed')}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {readings.map((reading) => (
            <tr key={reading.month}>
              <th scope="row">{format.month(reading.month)}</th>
              <td className="num">
                {reading.consumption === null
                  ? t('manager.heat.missing')
                  : format.volume(reading.consumption)}
              </td>
              <td>{t(reading.closed ? 'manager.heat.closed' : 'manager.heat.open')}</td>
              {unshared && (
                <td className="num">
                  {reading.undistributed !== undefined && format.money(reading.undistributed)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
