import { schema, SEED_ACCOUNTANT } from '@kvartplata/db'
import { cloneDatabase, type TestDatabase } from '@kvartplata/db/testing'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { SEED, startApi, type TestApi } from '../testing/api.ts'

let database: TestDatabase
let api: TestApi

beforeAll(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'seeded')
  api = await startApi({ DATABASE_URL: database.url, REDIS_URL: `${inject('redisUrl')}/1` })
})
afterAll(async () => {
  await api.close()
  await database.close()
})

interface Notification {
  id: string
  createdAt: string
}

describe('notifications', () => {
  it('shows a user only their own, newest first', async () => {
    for (const userId of [SEED.user('0001'), SEED.user('0002')]) {
      const client = await api.signIn(userId)
      const answer = await client.get('/notifications')
      expect(answer.status).toBe(200)
      const shown = (answer.body as { notifications: Notification[] }).notifications
      const own = await database.db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.userId, userId))
      expect(shown.length).toBeGreaterThan(0)
      expect(shown.map((row) => row.id).toSorted()).toEqual(own.map((row) => row.id).toSorted())
      const times = shown.map((row) => row.createdAt)
      expect(times).toEqual(times.toSorted().toReversed())
    }
  })

  it('is empty for who has none and closed without a session', async () => {
    const accountant = await api.signIn(SEED_ACCOUNTANT)
    await expect(accountant.get('/notifications')).resolves.toMatchObject({
      status: 200,
      body: { notifications: [] },
    })
    await expect(api.anonymous.get('/notifications')).resolves.toMatchObject({ status: 401 })
  })
})
