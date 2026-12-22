import { SEED, setTime, startApi, type TestApi } from '@kvartplata/api/testing'
import { createClock, instantOf, schema } from '@kvartplata/db'
import { cloneDatabase, type TestDatabase } from '@kvartplata/db/testing'
import { kyivInstant } from '@kvartplata/domain'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'

let api: TestApi
/** A copy set up as in production: secure cookies, no test clock. */
let production: TestApi
let database: TestDatabase

beforeAll(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'seeded')
  const environment = { DATABASE_URL: database.url, REDIS_URL: `${inject('redisUrl')}/1` }
  api = await startApi(environment)
  production = await startApi({
    ...environment,
    CLOCK_OFFSET_ENABLED: 'false',
    COOKIE_SECURE: 'true',
  })
})
afterAll(async () => {
  await api.close()
  await production.close()
  await database.close()
})

const userId = SEED.user('0001')
const signIn = (target: TestApi) => target.anonymous.post('/auth/session', { userId })

describe('sessions', () => {
  it('lists the seed users and refuses an unknown one', async () => {
    const answer = await api.anonymous.get('/auth/users')
    expect((answer.body as { users: unknown[] }).users).toHaveLength(86)
    const unknown = await api.anonymous.post('/auth/session', {
      userId: '00000000-0000-4000-8000-000000000000',
    })
    expect(unknown.status).toBe(404)
    expect(unknown.headers.get('set-cookie')).toBeNull()
  })

  it('sets a cookie scripts cannot read, secure when configured', async () => {
    const flags = /^kv_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000/
    const local = (await signIn(api)).headers.get('set-cookie')
    expect(local).toMatch(flags)
    expect(local).not.toContain('Secure')
    const secure = (await signIn(production)).headers.get('set-cookie')
    expect(secure).toMatch(flags)
    expect(secure).toMatch(/; Secure$/)
  })

  it('ends at sign-out', async () => {
    const client = await api.signIn(userId)
    await expect(client.get('/auth/me')).resolves.toMatchObject({
      status: 200,
      body: { id: userId, role: 'owner' },
    })
    const out = await client.call('DELETE', '/auth/session')
    expect(out.status).toBe(204)
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0')
    await expect(client.get('/auth/me')).resolves.toMatchObject({ status: 401 })
  })

  it('is not ended by a moved test clock, only by its own expiry', async () => {
    const client = await api.signIn(userId)
    await setTime(database, kyivInstant('2031-01-01', 12))
    await expect(client.get('/auth/me')).resolves.toMatchObject({ status: 200 })
    await database.db.update(schema.sessions).set({ expiresAt: instantOf('2000-01-01T00:00:00Z') })
    await expect(client.get('/auth/me')).resolves.toMatchObject({ status: 401 })
  })

  it('remembers the chosen language', async () => {
    const client = await api.signIn(userId)
    await expect(client.call('PUT', '/auth/locale', { locale: 'de' })).resolves.toMatchObject({
      status: 400,
    })
    await expect(client.call('PUT', '/auth/locale', { locale: 'en' })).resolves.toMatchObject({
      status: 200,
      body: { locale: 'en' },
    })
    await expect((await api.signIn(userId)).get('/auth/me')).resolves.toMatchObject({
      body: { locale: 'en' },
    })
  })
})

describe('test clock', () => {
  const body = { now: '2027-03-22T10:00:00.000Z' }

  it('needs the secret', async () => {
    const offset = async () => (await database.db.select().from(schema.clockOffset))[0]?.offsetMs
    const before = await offset()
    const send = (secret?: string) =>
      api.anonymous.call(
        'PUT',
        '/test/clock',
        body,
        secret === undefined ? {} : { 'x-test-secret': secret },
      )
    await expect(send()).resolves.toMatchObject({ status: 403 })
    await expect(send('wrong-secret-000000')).resolves.toMatchObject({ status: 403 })
    expect(await offset()).toBe(before)
    await expect(send('test-clock-secret-0000')).resolves.toMatchObject({ status: 204 })
    const now = await createClock(database.db, { offsetEnabled: true }).now()
    expect(Math.abs(now.getTime() - instantOf(body.now).getTime())).toBeLessThan(60_000)
  })

  it('does not exist when the clock is off', async () => {
    const answer = await production.anonymous.call('PUT', '/test/clock', body, {
      'x-test-secret': 'test-clock-secret-0000',
    })
    expect(answer.status).toBe(404)
  })
})
