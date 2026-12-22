import { isMessageKey } from '../lib/i18n.ts'
import { ui } from '../server/session.ts'

/** The confirmation a redirect carries; only `notice.*` messages can be shown. */
export async function Notice({ code }: { code: string | string[] | undefined }) {
  const { t } = await ui()
  if (typeof code !== 'string' || !code.startsWith('notice.') || !isMessageKey(code)) return null
  return (
    <p role="status" className="notice">
      {t(code)}
    </p>
  )
}
