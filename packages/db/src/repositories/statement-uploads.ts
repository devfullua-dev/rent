import { createHash } from 'node:crypto'
import { parseStatement } from '@kvartplata/domain'
import { eq } from 'drizzle-orm'
import type { Db, Tx } from '../client.ts'
import { deriveId } from '../ids.ts'
import { statementUploads } from '../schema/index.ts'
import { lockLedger } from '../sql/locks.ts'
import { found, RepositoryError } from './errors.ts'
import { enqueueJob } from './outbox.ts'
import { importStatement, type ImportResult } from './payments.ts'

export type UploadRow = typeof statementUploads.$inferSelect

export const statementJobKey = (statementId: string): string => `statement:${statementId}`

/**
 * Accepts a file for parsing. Needs only PostgreSQL, so it works with Redis away. The same file
 * again answers with what is already known; a failed one is queued once more.
 */
export async function submitStatement(
  db: Db,
  input: { content: string; userId: string; requestId: string; now: Date },
): Promise<UploadRow> {
  const { content, userId, requestId, now } = input
  const parsed = parseStatement(content)
  if (!parsed.ok) {
    throw new RepositoryError('invalid', 'the statement cannot be read', [], parsed.errors)
  }
  const id = deriveId('statement', createHash('sha256').update(content).digest('hex'))
  return db.transaction(async (tx) => {
    // A closing period must see the file as waiting, or wait for it to be committed.
    await lockLedger(tx, 'shared')
    const fresh = {
      id,
      content,
      uploadedBy: userId,
      uploadedAt: now,
      status: 'pending' as const,
      rowCount: parsed.rows.length,
      errors: [],
    }
    const [written] = await tx.insert(statementUploads).values(fresh).onConflictDoNothing().returning()
    let row = written
    if (!row) {
      const [known] = await tx
        .select()
        .from(statementUploads)
        .where(eq(statementUploads.id, id))
        .for('update')
      row = found(known, 'statement')
      if (row.status !== 'failed') return row
      const again = { status: 'pending' as const, errors: [] }
      await tx.update(statementUploads).set(again).where(eq(statementUploads.id, id))
      row = { ...row, ...again }
    }
    await enqueueJob(tx, {
      job: 'statement.parse',
      key: statementJobKey(id),
      payload: { requestId, statementId: id },
      now,
    })
    return row
  })
}

/** Imports an accepted file and records the result, inside the transaction of its job. */
export async function processStatement(
  tx: Tx,
  statementId: string,
  now: Date,
): Promise<ImportResult> {
  const [row] = await tx.select().from(statementUploads).where(eq(statementUploads.id, statementId))
  const upload = found(row, 'statement')
  const result = await importStatement(tx, {
    text: upload.content,
    userId: upload.uploadedBy,
    now,
  })
  const { added, duplicates, unrecognised } = result
  await tx
    .update(statementUploads)
    .set({ status: 'processed', added, duplicates, unrecognised })
    .where(eq(statementUploads.id, statementId))
  return result
}

/** Records why a file was refused; nothing of it was imported. */
export async function rejectStatement(
  tx: Tx,
  statementId: string,
  errors: readonly { line: number; reason: string }[],
): Promise<void> {
  await tx
    .update(statementUploads)
    .set({ status: 'failed', errors: [...errors] })
    .where(eq(statementUploads.id, statementId))
}
