import { randomUUID } from 'node:crypto'
import { JOB_CATALOG, type JobName, type JobPayload } from '@kvartplata/contracts'
import { and, asc, desc, eq, isNull, lte, or } from 'drizzle-orm'
import { later } from '../clock/clock.ts'
import type { Db, Tx } from '../client.ts'
import type { JobQueue } from '../redis/queue.ts'
import { outbox } from '../schema/index.ts'
import { plusOne } from '../sql/constraints.ts'
import { lockLedger } from '../sql/locks.ts'

export type OutboxRow = typeof outbox.$inferSelect

const unfinishedRows = and(isNull(outbox.finishedAt), isNull(outbox.failedAt))

/**
 * Records work in the transaction of the action that asks for it. While a job of the same key is
 * unfinished, asking again returns it.
 */
export async function enqueueJob<Name extends JobName>(
  tx: Db | Tx,
  input: { job: Name; key: string; payload: JobPayload<Name>; now: Date },
): Promise<string> {
  const { job, key, now } = input
  const payload = JOB_CATALOG[job].parse(input.payload) as Record<string, string>
  for (;;) {
    const [written] = await tx
      .insert(outbox)
      .values({ id: randomUUID(), job, key, payload, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: outbox.id })
    if (written) return written.id
    const [waiting] = await tx
      .select({ id: outbox.id })
      .from(outbox)
      .where(and(eq(outbox.key, key), unfinishedRows))
    if (waiting) return waiting.id
    // It finished between the two statements: queue the new one.
  }
}

/**
 * Hands unfinished work to the queue: new rows at once, and after `leaseMs` anything the queue no
 * longer holds, for example after FLUSHALL. Copies skip the rows another one is sending.
 */
export async function dispatchJobs(
  db: Db,
  queue: Pick<JobQueue, 'ready' | 'add' | 'holds'>,
  options: { now: Date; leaseMs: number },
): Promise<number> {
  const { now, leaseMs } = options
  // Before any row is locked: a copy that cannot reach Redis must not keep the others waiting.
  await queue.ready()
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(outbox)
      .where(
        and(
          unfinishedRows,
          or(isNull(outbox.dispatchedAt), lte(outbox.dispatchedAt, later(now, -leaseMs))),
        ),
      )
      .orderBy(asc(outbox.createdAt), asc(outbox.id))
      .limit(100)
      .for('update', { skipLocked: true })
    let sent = 0
    for (const row of due) {
      let attempts = row.attempts
      const held = attempts > 0 && (await queue.holds(`${row.id}-${String(attempts)}`))
      if (!held) {
        attempts += 1
        await queue.add(row.job, row.payload, `${row.id}-${String(attempts)}`)
        sent += 1
      }
      await tx.update(outbox).set({ dispatchedAt: now, attempts }).where(eq(outbox.id, row.id))
    }
    return sent
  })
}

/**
 * Does the work of a job and marks it finished in one transaction, so it takes effect once however
 * many times the job is delivered. `ledger` is the strongest ledger lock the work needs: it is
 * taken before the row, in the order every writer follows.
 */
export async function runJob(
  db: Db,
  input: { id: string; ledger: 'shared' | 'exclusive'; now: Date },
  work: (tx: Tx) => Promise<void>,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockLedger(tx, input.ledger)
    const [row] = await tx.select().from(outbox).where(eq(outbox.id, input.id)).for('update')
    if (row?.finishedAt !== null || row.failedAt !== null) return false
    await work(tx)
    await tx.update(outbox).set({ finishedAt: input.now, error: null }).where(eq(outbox.id, row.id))
    return true
  })
}

/** A final refusal: the job is not sent again, and `also` records it where the user looks. */
export async function failJob(
  db: Db,
  input: { id: string; error: string; now: Date },
  also?: (tx: Tx) => Promise<void>,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockLedger(tx, 'shared')
    const failed = await tx
      .update(outbox)
      .set({ failedAt: input.now, error: input.error })
      .where(and(eq(outbox.id, input.id), unfinishedRows))
      .returning({ id: outbox.id })
    if (failed.length > 0) await also?.(tx)
  })
}

/** Counts an unexpected failure and answers how many there were. */
export async function noteFailure(db: Db, id: string): Promise<number> {
  const [row] = await db
    .update(outbox)
    .set({ failures: plusOne(outbox.failures) })
    .where(eq(outbox.id, id))
    .returning({ failures: outbox.failures })
  return row?.failures ?? 0
}

/** The newest job of a key, or `null` when none was asked for. */
export async function latestJob(db: Db | Tx, key: string): Promise<OutboxRow | null> {
  const [row] = await db
    .select()
    .from(outbox)
    .where(eq(outbox.key, key))
    .orderBy(desc(outbox.createdAt), desc(outbox.id))
    .limit(1)
  return row ?? null
}
