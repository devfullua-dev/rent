import { eq } from 'drizzle-orm'
import type { Db } from '../client.ts'
import { clockOffset } from '../schema/index.ts'

export interface Clock {
  now: () => Promise<Date>
  /** Moves the clock of every copy; refused unless the offset is switched on. */
  setOffset: (offsetMs: number) => Promise<void>
}

/**
 * The only module that reads the time. The shifted clock of tests is off by default; when on,
 * the offset lives in PostgreSQL so that all copies see one time.
 */
export function createClock(db: Db, options: { offsetEnabled?: boolean } = {}): Clock {
  const enabled = options.offsetEnabled === true
  return {
    now: async () => {
      if (!enabled) return new Date()
      const [row] = await db.select().from(clockOffset).where(eq(clockOffset.id, 1))
      return new Date(Date.now() + (row?.offsetMs ?? 0))
    },
    setOffset: async (offsetMs) => {
      if (!enabled) throw new Error('the clock offset is switched off')
      if (!Number.isSafeInteger(offsetMs)) throw new RangeError('offset must be whole milliseconds')
      await db
        .insert(clockOffset)
        .values({ id: 1, offsetMs })
        .onConflictDoUpdate({ target: clockOffset.id, set: { offsetMs } })
    },
  }
}
