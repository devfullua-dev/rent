import { cloneDatabase } from '@kvartplata/db/testing'
import { SEED_ACCOUNTANT } from '@kvartplata/db'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { startApi, type TestApi } from '@kvartplata/api/testing'

let api: TestApi
let close: () => Promise<void>

beforeAll(async () => {
  const database = await cloneDatabase(inject('postgresUrl'), 'seeded')
  close = database.close
  api = await startApi({ DATABASE_URL: database.url, REDIS_URL: `${inject('redisUrl')}/1` })
})
afterAll(async () => {
  await api.close()
  await close()
})

describe('smoke', () => {
  it('answers health, signs in and refuses as problems', async () => {
    await expect(api.anonymous.get('/health')).resolves.toMatchObject({ status: 200 })
    const accountant = await api.signIn(SEED_ACCOUNTANT)
    await expect(accountant.get('/auth/me')).resolves.toMatchObject({ status: 200 })
    const answers = [
      await api.anonymous.get('/auth/me'),
      await api.anonymous.get('/nothing'),
      await api.anonymous.call('POST', '/auth/session', '{broken'),
      await api.anonymous.call('POST', '/auth/session', `"${'x'.repeat(5_000_000)}"`),
      await api.anonymous.post('/auth/session', { userId: 'no' }),
      await api.anonymous.call('GET', '/auth/me', undefined, { cookie: 'kv_session=%%%' }),
    ]
    expect(answers.map((answer) => answer.status)).toEqual([401, 404, 400, 413, 400, 401])
    for (const answer of answers) {
      expect(answer.headers.get('content-type')).toContain('application/problem+json')
    }
    expect(api.logs.filter((line) => typeof line.requestId !== 'string')).toEqual([])
  })
})
