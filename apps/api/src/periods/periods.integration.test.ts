import {
  periodDetailsSchema,
  periodListSchema,
  periodSchema,
  problemSchema,
  receiptSchema,
} from '@kvartplata/contracts'
import {
  allocatePayment,
  calculatePeriod,
  decideReading,
  failJob,
  latestJob,
  saveHeatReading,
  schema,
  SEED_ACCOUNTANT,
  seedManager,
  unallocatedPayments,
} from '@kvartplata/db'
import { cloneDatabase, startRedis, type TestDatabase } from '@kvartplata/db/testing'
import { kyivInstant } from '@kvartplata/domain'
import { asc, eq } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { SEED, setTime, startApi, type Client, type TestApi } from '../testing/api.ts'

let database: TestDatabase
let redis: Awaited<ReturnType<typeof startRedis>>
let api: TestApi
let accountant: Client
let redisStopped = false

beforeAll(async () => {
  // Its own Redis: seeded ids repeat in every database, and this file stops the server.
  redis = await startRedis()
  database = await cloneDatabase(inject('postgresUrl'), 'seeded')
  await setTime(database, kyivInstant('2027-01-05', 12))
  api = await startApi({ DATABASE_URL: database.url, REDIS_URL: `${redis.getConnectionUrl()}/1` })
  accountant = await api.signIn(SEED_ACCOUNTANT)
})

afterAll(async () => {
  await api.close()
  await database.close()
  if (!redisStopped) await redis.stop()
})

const cli = async (...args: string[]): Promise<string> =>
  (await redis.exec(['redis-cli', '-n', '1', '--raw', ...args])).output.trim()
const cacheKeys = async (): Promise<string[]> =>
  (await cli('keys', 'kvartplata:cache:*')).split('\n').filter((key) => key !== '')

const details = async (month: string) => {
  const answer = await accountant.get(`/periods/${month}`)
  expect(answer.status).toBe(200)
  return periodDetailsSchema.parse(answer.body)
}

const receiptPath = (number: string, month: string): string =>
  `/receipts/${SEED.account(number)}/${month}`

async function expectProblem(
  answer: Promise<{ status: number; body: unknown }>,
  status: number,
): Promise<ReturnType<typeof problemSchema.parse>> {
  const { status: actual, body } = await answer
  expect(actual).toBe(status)
  return problemSchema.parse(body)
}

/** An apartment that got a new owner: who had it first and who has it now. */
async function changedApartment() {
  const rows = await database.db.select().from(schema.accounts).orderBy(asc(schema.accounts.validFrom))
  const next = rows.find((row) => rows.some((old) => old.apartmentId === row.apartmentId && old !== row && old.validFrom < row.validFrom))
  const former = rows.find((row) => row.apartmentId === next?.apartmentId)
  if (!next || !former) throw new Error('the seed has no change of owner')
  return { former, next }
}

describe('periods', () => {
  it('lists every period and shows what blocks the open one', async () => {
    const answer = await accountant.get('/periods')
    expect(answer.status).toBe(200)
    const { periods } = periodListSchema.parse(answer.body)
    expect(periods).toHaveLength(13)
    expect(periods.at(-1)).toMatchObject({ month: '2026-12', status: 'open', calculation: null })
    expect(periods[0]).toMatchObject({ status: 'closed', draft: null, calculation: null })

    const open = await details('2026-12')
    expect(open.blockers).toContain('pending-readings')
    expect(open.blockers).toContain('unallocated-payments')
    expect(open.receipts.length).toBeGreaterThan(0)
    expect(open.receipts.every((receipt) => !receipt.closed && !receipt.stale)).toBe(true)

    const closed = await details('2026-11')
    expect(closed.blockers).toEqual([])
    expect(closed.receipts.every((receipt) => receipt.closed && !receipt.stale)).toBe(true)
    await expectProblem(accountant.get('/periods/2027-05'), 404)
    await expectProblem(accountant.get('/periods/soon'), 400)
  })

  it('refuses to calculate or close what cannot be, and other roles', async () => {
    await expectProblem(accountant.post('/periods/2026-11/calculation'), 409)
    await expectProblem(accountant.post('/periods/2027-05/calculation'), 404)
    await expectProblem(accountant.post('/periods/2027-05/closing'), 404)
    const refused = await expectProblem(accountant.post('/periods/2026-12/closing'), 409)
    expect(refused.type).toBe('urn:kvartplata:problem:period-not-ready')
    expect(refused.blockers).toContain('pending-readings')
    const owner = await api.signIn(SEED.user('0001'))
    await expectProblem(owner.post('/periods/2026-12/calculation'), 403)
    await expectProblem(owner.post('/periods/2026-12/closing'), 403)
    await expect(database.db.select().from(schema.outbox)).resolves.toEqual([])
  })

  it('queues one calculation however often it is asked, and shows why it failed', async () => {
    const ask = () => accountant.post('/periods/2026-12/calculation')
    const answers = await Promise.all([ask(), ask(), ask()])
    expect(answers.map((answer) => answer.status)).toEqual([202, 202, 202])
    expect(answers[0].body).toEqual({ status: 'queued' })
    const jobs = await database.db.select().from(schema.outbox)
    expect(jobs).toHaveLength(1)
    expect((await details('2026-12')).period.calculation).toEqual({ status: 'queued', error: null })

    const job = await latestJob(database.db, 'period:2026-12')
    await failJob(database.db, {
      id: job?.id ?? '',
      error: 'previous-open',
      now: kyivInstant('2027-01-05', 12),
    })
    expect((await details('2026-12')).period.calculation).toEqual({
      status: 'failed',
      error: 'previous-open',
    })
  })

  it('reports a draft that the data has outgrown, then closes once', async () => {
    const now = kyivInstant('2027-01-05', 12)
    const [pending] = await database.db
      .select()
      .from(schema.waterReadings)
      .where(eq(schema.waterReadings.status, 'pending'))
    await decideReading(database.db, {
      readingId: pending?.id ?? '',
      decision: 'rejected',
      userId: seedManager(1),
      now,
    })
    const outdated = await details('2026-12')
    expect(outdated.blockers).toContain('draft-outdated')
    expect(outdated.period.draft?.stale).toBe(true)
    expect(outdated.receipts.every((receipt) => receipt.stale)).toBe(true)

    for (const payment of await unallocatedPayments(database.db)) {
      await allocatePayment(database.db, {
        paymentId: payment.id,
        parts: [{ accountId: SEED.account('0001'), amount: payment.rest }],
        userId: SEED_ACCOUNTANT,
        now,
        idempotencyKey: randomUUID(),
      })
    }
    await calculatePeriod(database.db, '2026-12', now)
    expect((await details('2026-12')).blockers).toEqual([])

    const close = () => accountant.post('/periods/2026-12/closing')
    const [first, second] = await Promise.all([close(), close()])
    expect([first.status, second.status]).toEqual([200, 200])
    expect(periodSchema.parse(first.body)).toMatchObject({
      status: 'closed',
      draft: null,
      calculation: null,
    })
    expect(second.body).toEqual(first.body)
    await expect(close()).resolves.toMatchObject({ status: 200, body: first.body })
    expect((await details('2026-12')).blockers).toEqual([])
  })
})

describe('receipts', () => {
  it('gives each role only its own receipts, also to a former owner', async () => {
    const { former, next } = await changedApartment()
    const month = '2026-01'
    const path = `/receipts/${former.id}/${month}`
    const formerOwner = await api.signIn(former.userId)
    const newOwner = await api.signIn(next.userId)
    await expect(formerOwner.get(path)).resolves.toMatchObject({ status: 200 })
    await expect(accountant.get(path)).resolves.toMatchObject({ status: 200 })
    await expectProblem(newOwner.get(path), 403)

    const own = await api.signIn(seedManager(1))
    const other = await api.signIn(seedManager(2))
    await expect(own.get(receiptPath('0001', month))).resolves.toMatchObject({ status: 200 })
    await expectProblem(other.get(receiptPath('0001', month)), 403)
    // Refused before anything about the month is looked at.
    await expectProblem(newOwner.get(receiptPath('0001', '2030-01')), 403)
    await expectProblem(accountant.get(receiptPath('0001', '2030-01')), 404)
    await expectProblem(accountant.get(`/receipts/${randomUUID()}/${month}`), 404)
    await expectProblem(api.anonymous.get(path), 401)
  })

  it('shows a preliminary receipt to the accountant alone and caches none of it', async () => {
    const now = kyivInstant('2027-02-02', 12)
    await setTime(database, now)
    await accountant.post('/periods/2027-01/calculation')
    for (const house of [1, 2]) {
      await saveHeatReading(database.db, {
        houseId: SEED.house(house),
        month: '2027-01',
        consumption: 20_000,
      })
    }
    await calculatePeriod(database.db, '2027-01', now)
    await cli('flushdb')
    const answer = await accountant.get(receiptPath('0001', '2027-01'))
    expect(answer.status).toBe(200)
    expect(receiptSchema.parse(answer.body)).toMatchObject({ closed: false, stale: false })
    const owner = await api.signIn(SEED.user('0001'))
    const manager = await api.signIn(seedManager(1))
    await expectProblem(owner.get(receiptPath('0001', '2027-01')), 404)
    await expectProblem(manager.get(receiptPath('0001', '2027-01')), 404)
    await expect(cacheKeys()).resolves.toEqual([])
  })

  it('caches a closed receipt under the prefix with a time to live, names read afresh', async () => {
    const owner = await api.signIn(SEED.user('0001'))
    const path = receiptPath('0001', '2026-11')
    await cli('flushdb')
    const first = await owner.get(path)
    expect(first.status).toBe(200)
    const keys = await cacheKeys()
    expect(keys).toHaveLength(1)
    const [key = ''] = keys
    expect(key).toMatch(/^kvartplata:cache:v1:receipt:/)
    expect(Number(await cli('ttl', key))).toBeGreaterThan(0)
    await expect(cli('get', key)).resolves.not.toContain('ownerName')

    const user = SEED.user('0001')
    await database.db.update(schema.users).set({ name: 'Renamed' }).where(eq(schema.users.id, user))
    const second = await owner.get(path)
    expect(second.body).toEqual({ ...(first.body as object), ownerName: 'Renamed' })

    for (const invalid of ['not json', '{"total":"a lot"}']) {
      await cli('set', key, invalid, 'EX', '100')
      await expect(owner.get(path)).resolves.toMatchObject({ status: 200, body: second.body })
      await expect(cli('get', key)).resolves.not.toBe(invalid)
    }
  })

  // Last: the server does not come back.
  it('serves receipts and takes calculations with Redis unreachable', async () => {
    const path = receiptPath('0001', '2026-11')
    const before = await accountant.get(path)
    await redis.stop()
    redisStopped = true
    await expect(accountant.get(path)).resolves.toMatchObject({ status: 200, body: before.body })
    await expect(accountant.post('/periods/2027-02/calculation')).resolves.toMatchObject({
      status: 202,
    })
  })
})
