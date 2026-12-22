import { createHash, randomBytes } from 'node:crypto'
import { and, asc, eq, gt, lte } from 'drizzle-orm'
import { later } from '../clock/clock.ts'
import type { Db } from '../client.ts'
import { sessions, users } from '../schema/index.ts'

export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000

export type UserRow = typeof users.$inferSelect

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

export function listUsers(db: Db): Promise<UserRow[]> {
  return db.select().from(users).orderBy(asc(users.role), asc(users.name), asc(users.id))
}

/** `null` when there is no such user. `now` is the unshifted clock. */
export async function startSession(
  db: Db,
  userId: string,
  now: Date,
): Promise<{ token: string; user: UserRow } | null> {
  const [user] = await db.select().from(users).where(eq(users.id, userId))
  if (!user) return null
  const token = randomBytes(32).toString('base64url')
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lte(sessions.expiresAt, now)))
  await db.insert(sessions).values({
    tokenHash: hashOf(token),
    userId,
    createdAt: now,
    expiresAt: later(now, SESSION_LIFETIME_MS),
  })
  return { token, user }
}

export async function sessionUser(db: Db, token: string, now: Date): Promise<UserRow | null> {
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashOf(token)), gt(sessions.expiresAt, now)))
  return row?.user ?? null
}

export async function endSession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashOf(token)))
}

export async function setLocale(db: Db, userId: string, locale: 'uk' | 'en'): Promise<void> {
  await db.update(users).set({ locale }).where(eq(users.id, userId))
}
