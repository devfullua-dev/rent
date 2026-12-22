import { translateCode } from '../../lib/i18n.ts'
import { ui } from '../../server/session.ts'
import type { House } from './house-labels.ts'

export async function Apartments({ house }: { house: House }) {
  const { t, format } = await ui()
  return (
    <section aria-labelledby="apartments-title">
      <h2 id="apartments-title">{t('manager.apartments.title')}</h2>
      <div
        className="scroll"
        role="region"
        tabIndex={0}
        aria-label={t('manager.apartments.caption')}
      >
        <table>
          <caption>{t('manager.apartments.caption')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('manager.apartments.number')}</th>
              <th scope="col" className="num">
                {t('manager.apartments.entrance')}
              </th>
              <th scope="col" className="num">
                {t('manager.apartments.area')}
              </th>
              <th scope="col" className="num">
                {t('manager.apartments.residents')}
              </th>
              <th scope="col">{t('manager.apartments.owners')}</th>
              <th scope="col">{t('manager.apartments.meters')}</th>
            </tr>
          </thead>
          <tbody>
            {house.apartments.map((apartment) => (
              <tr key={apartment.id}>
                <th scope="row">{apartment.number}</th>
                <td className="num">{apartment.entrance}</td>
                <td className="num">{format.area(apartment.area)}</td>
                <td className="num">{apartment.residents}</td>
                <td>
                  <ul>
                    {apartment.accounts.map((account) => (
                      <li key={account.accountId}>
                        {t('manager.apartments.owner', {
                          account: account.number,
                          owner: account.ownerName,
                          date: format.date(account.validFrom),
                        })}
                      </li>
                    ))}
                  </ul>
                </td>
                <td>
                  <ul>
                    {apartment.meters.map((meter) => (
                      <li key={meter.meterId}>
                        {translateCode(t, 'manager.service', meter.service)} {meter.serial}
                        {meter.removedOn !== null && (
                          <span className="badge">
                            {t('manager.meter.removed', { date: format.date(meter.removedOn) })}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
