import type { StatementView } from '@kvartplata/contracts'
import { translateCode } from '../../lib/i18n.ts'
import { ui } from '../../server/session.ts'

/** Uploaded files and what the parsing of each gave. */
export async function StatementList({ statements }: { statements: StatementView[] }) {
  const { t, format } = await ui()
  if (statements.length === 0) return <p>{t('common.nothing')}</p>
  const count = (value: number | null) => value ?? t('statements.unknown')
  return (
    <div className="scroll" role="region" aria-labelledby="statement-list" tabIndex={0}>
      <table>
        <caption id="statement-list">{t('statements.list')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('statements.uploadedAt')}</th>
            <th scope="col">{t('statements.statusColumn')}</th>
            <th scope="col" className="num">
              {t('statements.rows')}
            </th>
            <th scope="col" className="num">
              {t('statements.added')}
            </th>
            <th scope="col" className="num">
              {t('statements.duplicates')}
            </th>
            <th scope="col" className="num">
              {t('statements.unrecognised')}
            </th>
            <th scope="col">{t('statements.errors')}</th>
          </tr>
        </thead>
        <tbody>
          {statements.map((statement) => (
            <tr key={statement.id}>
              <th scope="row">{format.instant(statement.uploadedAt)}</th>
              <td>{translateCode(t, 'statements.status', statement.status)}</td>
              <td className="num">{statement.rows}</td>
              <td className="num">{count(statement.added)}</td>
              <td className="num">{count(statement.duplicates)}</td>
              <td className="num">{count(statement.unrecognised)}</td>
              <td>
                {statement.errors.length > 0 ? (
                  <ul>
                    {statement.errors.map(({ line, reason }) => (
                      <li key={`${String(line)}-${reason}`}>
                        {t('error.line', { line, reason: translateCode(t, 'reason', reason) })}
                      </li>
                    ))}
                  </ul>
                ) : (
                  t(statement.status === 'failed' ? 'statements.failedNoLines' : 'statements.none')
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
