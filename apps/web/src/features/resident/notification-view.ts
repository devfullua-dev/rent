import { idSchema, monthSchema } from '@kvartplata/contracts'
import type { Format } from '../../lib/format.ts'
import type { Translate } from '../../lib/i18n.ts'

export interface NotificationView {
  text: string
  /** The receipt the message is about. */
  href: string | null
}

/**
 * `data` is open: a value that is missing or has another shape gives the general message instead
 * of a failed page.
 */
export function notificationView(
  t: Translate,
  format: Format,
  kind: string,
  data: Record<string, string | number>,
  accountNumbers: ReadonlyMap<string, string>,
): NotificationView {
  const month = monthSchema.safeParse(data.month)
  const account = idSchema.safeParse(data.accountId)
  const number = account.success ? accountNumbers.get(account.data) : undefined
  const amount = data.amount
  if (kind === 'reading-reminder' && month.success) {
    const text = t('notifications.readingReminder', { month: format.month(month.data) })
    return { text, href: null }
  }
  if (kind === 'receipt-ready' && month.success && account.success) {
    const values = { month: format.month(month.data), account: number ?? '' }
    return {
      text:
        number === undefined
          ? t('notifications.receiptReady', values)
          : t('notifications.receiptReadyFor', values),
      href: `/account/${month.data}?account=${account.data}`,
    }
  }
  if (kind === 'payment-received' && typeof amount === 'number' && Number.isSafeInteger(amount)) {
    const values = { amount: format.money(amount), account: number ?? '' }
    return {
      text:
        number === undefined
          ? t('notifications.paymentReceived', values)
          : t('notifications.paymentReceivedFor', values),
      href: null,
    }
  }
  return { text: t('notifications.other', { kind }), href: null }
}
