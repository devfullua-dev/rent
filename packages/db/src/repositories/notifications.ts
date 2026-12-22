import { dateInMonth, kyivDate, kyivInstant, monthOf, monthsBetween, ruleAt } from '@kvartplata/domain'
import { asc } from 'drizzle-orm'
import type { Db, Tx } from '../client.ts'
import { deriveId } from '../ids.ts'
import { accounts, notifications, periods } from '../schema/index.ts'
import { loadRules } from './rules.ts'

export interface Notice {
  userId: string
  kind: 'reading-reminder' | 'receipt-ready' | 'payment-received'
  /** One notification per key, whoever and however often writes it. */
  dedupeKey: string
  data: Record<string, string | number>
}

export async function notify(tx: Db | Tx, notices: readonly Notice[], now: Date): Promise<number> {
  if (notices.length === 0) return 0
  const rows = [...notices]
    .sort((a, b) => (a.dedupeKey < b.dedupeKey ? -1 : 1))
    .map((notice) => ({ id: deriveId('notification', notice.dedupeKey), createdAt: now, ...notice }))
  const written = await tx.insert(notifications).values(rows).onConflictDoNothing().returning()
  return written.length
}

/**
 * Reminds every owner once per month that readings are accepted. Every reminder that is due and
 * was not written yet is written, so a stopped worker loses none.
 */
export async function remindOfReadings(db: Db, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const [first] = await tx.select().from(periods).orderBy(asc(periods.month)).limit(1)
    if (!first) return 0
    const { readingRules } = await loadRules(tx)
    const owners = await tx.select().from(accounts).orderBy(asc(accounts.validFrom))
    const notices: Notice[] = []
    for (const month of monthsBetween(first.month, monthOf(kyivDate(now)))) {
      const { reminderHour, value } = ruleAt(readingRules, dateInMonth(month, 1), 'reading rules')
      const date = dateInMonth(month, value.windowFromDay)
      if (kyivInstant(date, reminderHour) > now) continue
      const current = new Map<string, string>()
      for (const account of owners) {
        if (account.validFrom <= date) current.set(account.apartmentId, account.userId)
      }
      for (const userId of new Set(current.values())) {
        notices.push({
          userId,
          kind: 'reading-reminder',
          dedupeKey: `reminder:${month}:${userId}`,
          data: { month },
        })
      }
    }
    return notify(tx, notices, now)
  })
}
