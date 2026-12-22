import {
  failJob,
  processStatement,
  rejectStatement,
  schema,
  SEED_ACCOUNTANT,
  seedManager,
} from '@kvartplata/db'
import { cloneDatabase, type TestDatabase } from '@kvartplata/db/testing'
import { statement } from '@kvartplata/db/testing'
import { kyivInstant } from '@kvartplata/domain'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { SEED, setTime, startApi, type Client, type TestApi } from '../testing/api.ts'

let database: TestDatabase
let api: TestApi
let accountant: Client

beforeAll(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'seeded')
  await setTime(database, kyivInstant('2026-12-23', 12))
  api = await startApi({ DATABASE_URL: database.url, REDIS_URL: `${inject('redisUrl')}/1` })
  accountant = await api.signIn(SEED_ACCOUNTANT)
})
afterAll(async () => {
  await api.close()
  await database.close()
})

interface View {
  id: string
  uploadedAt: string
  status: string
  rows: number
  added: number | null
  errors: { line: number; reason: string }[]
}
const listed = async (): Promise<View[]> =>
  ((await accountant.get('/statements')).body as { statements: View[] }).statements
const upload = (content: string) => accountant.post('/statements', { content })

describe('statements', () => {
  it('lists the imports of the seed, which have no upload, as processed', async () => {
    const all = await listed()
    expect(all).toHaveLength(12)
    expect(all.map((row) => row.uploadedAt)).toEqual(
      all.map((row) => row.uploadedAt).toSorted().toReversed(),
    )
    for (const row of all) {
      expect(row).toMatchObject({ status: 'processed', added: null, errors: [] })
    }
    await expect(accountant.get(`/statements/${all[0]?.id ?? ''}`)).resolves.toMatchObject({
      status: 200,
      body: all[0],
    })
  })

  it('accepts a file once however often it is sent, and shows the result', async () => {
    const content = statement(['10.12.2026', '100', 'UP-1', 'ЛС 0001'])
    const [first, second] = await Promise.all([upload(content), upload(content)])
    expect(first.status).toBe(202)
    expect(second.status).toBe(202)
    expect(first.body).toMatchObject({ status: 'pending', rows: 1, added: null })
    const { id } = first.body as View
    expect(second.body).toMatchObject({ id })
    const jobs = await database.db.select().from(schema.outbox)
    expect(jobs.filter((job) => job.key === `statement:${id}`)).toHaveLength(1)

    await database.db.transaction((tx) => processStatement(tx, id, kyivInstant('2026-12-23', 12)))
    await expect(accountant.get(`/statements/${id}`)).resolves.toMatchObject({
      body: { status: 'processed', added: 1, duplicates: 0, unrecognised: 0 },
    })
    await expect(upload(content)).resolves.toMatchObject({
      status: 202,
      body: { id, status: 'processed', added: 1 },
    })
    expect((await listed()).filter((row) => row.id === id)).toHaveLength(1)
  })

  it('shows why a file was refused, and queues it again when it is sent again', async () => {
    const content = statement(['10.12.2026', '100', 'UP-2', 'ЛС 0001'])
    const { id } = (await upload(content)).body as View
    const errors = [{ line: 2, reason: 'conflicting-reference' }]
    const [job] = await database.db
      .select()
      .from(schema.outbox)
      .where(eq(schema.outbox.key, `statement:${id}`))
    await failJob(
      database.db,
      { id: job?.id ?? '', error: 'invalid', now: kyivInstant('2026-12-23', 12) },
      (tx) => rejectStatement(tx, id, errors),
    )
    await expect(accountant.get(`/statements/${id}`)).resolves.toMatchObject({
      body: { status: 'failed', errors },
    })
    await expect(upload(content)).resolves.toMatchObject({
      status: 202,
      body: { status: 'pending', errors: [] },
    })
  })

  it('refuses an unreadable file with its lines and stores nothing', async () => {
    const before = (await listed()).length
    const answer = await upload(statement(['31.02.2026', '1', 'UP-3', 'ЛС 0001']))
    expect(answer).toMatchObject({
      status: 422,
      body: { lines: [{ line: 2, reason: 'bad-date' }] },
    })
    await expect(upload('')).resolves.toMatchObject({ status: 400 })
    await expect(upload(' \u0000')).resolves.toMatchObject({ status: 400 })
    expect(await listed()).toHaveLength(before)
  })

  it('answers only the accountant, and 404 for a statement that does not exist', async () => {
    const owner = await api.signIn(SEED.user('0001'))
    const manager = await api.signIn(seedManager(1))
    for (const client of [owner, manager]) {
      await expect(client.get('/statements')).resolves.toMatchObject({ status: 403 })
      await expect(client.post('/statements', { content: 'x' })).resolves.toMatchObject({
        status: 403,
      })
    }
    await expect(api.anonymous.get('/statements')).resolves.toMatchObject({ status: 401 })
    await expect(accountant.get(`/statements/${SEED.user('0001')}`)).resolves.toMatchObject({
      status: 404,
    })
    await expect(accountant.get('/statements/nope')).resolves.toMatchObject({ status: 400 })
  })
})
