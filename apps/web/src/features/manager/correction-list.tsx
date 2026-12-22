import { translateCode } from '../../lib/i18n.ts'
import type { Answer } from '../../server/api.ts'
import { ui } from '../../server/session.ts'
import { correctionDetails } from './correction-details.ts'
import type { House } from './house-labels.ts'

export async function CorrectionList({
  house,
  corrections,
}: {
  house: House
  corrections: Answer<'corrections'>['corrections']
}) {
  const { t, format } = await ui()
  const flats = house.apartments
  const names = {
    serials: new Map(
      flats.flatMap((flat) => flat.meters.map((meter) => [meter.meterId, meter.serial])),
    ),
    owners: new Map(house.owners.map((owner) => [owner.id, owner.name])),
    accounts: new Map(
      flats.flatMap((flat) => flat.accounts.map((item) => [item.accountId, item.number])),
    ),
  }
  return (
    <section aria-labelledby="corrections-title">
      <h2 id="corrections-title">{t('manager.corrections.title')}</h2>
      {corrections.length === 0 ? (
        <p>{t('manager.corrections.none')}</p>
      ) : (
        <div
          className="scroll"
          role="region"
          tabIndex={0}
          aria-label={t('manager.corrections.caption')}
        >
          <table>
            <caption>{t('manager.corrections.caption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('manager.corrections.created')}</th>
                <th scope="col">{t('manager.corrections.kind')}</th>
                <th scope="col">{t('manager.anomalies.apartment')}</th>
                <th scope="col">{t('manager.corrections.details')}</th>
                <th scope="col">{t('manager.reason')}</th>
                <th scope="col">{t('manager.corrections.applied')}</th>
              </tr>
            </thead>
            <tbody>
              {corrections.map((row) => (
                <tr key={row.id}>
                  <th scope="row">{format.instant(row.createdAt)}</th>
                  <td>{translateCode(t, 'manager.kind', row.kind)}</td>
                  <td>{row.apartment ?? t('manager.corrections.whole-house')}</td>
                  <td>
                    <ul>
                      {correctionDetails(row.details, { t, format, names }).map((item) => (
                        <li key={item.key}>
                          {t('manager.corrections.detail', {
                            label: item.label,
                            value: item.value,
                          })}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td>{row.reason}</td>
                  <td>
                    {row.appliedMonth === null
                      ? t('manager.corrections.pending')
                      : format.month(row.appliedMonth)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
