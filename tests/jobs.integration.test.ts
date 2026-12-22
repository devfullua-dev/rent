import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { startApi, type Client, type TestApi } from '@kvartplata/api/testing'
import {
  createClock,
  createJobQueue,
  createLogger,
  dispatchJobs,
  enqueueJob,
  later,
  QUEUE_PREFIX,
  schema,
  SEED_ACCOUNTANT,
} from '@kvartplata/db'
import {
  cloneDatabase,
  deadlockCount,
  flushStatistics,
  startRedis,
  statement,
  type TestDatabase,
} from '@kvartplata/db/testing'
import { kyivInstant } from '@kvartplata/domain'
import { loadConfig, startWorker, type RunningWorker } from '@kvartplata/worker'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest'

// Workers, FLUSHALL and a lost Redis would disturb the other files: this one has its own.
let redis: Awaited<ReturnType<typeof startRedis>>
let scenario = 0
let redisUrl: string
let database: TestDatabase
let apis: TestApi[] = []
let workers: RunningWorker[] = []
let workerLogs: Record<string, unknown>[] = []

beforeAll(async () => {
  redis = await startRedis()
})
afterAll(async () => {
  await redis.stop()
})

beforeEach(async () => {
  // A database and a Redis database of its own: the queue has one name for everything.
  redisUrl = `${redis.getConnectionUrl()}/${String(scenario++)}`
  database = await cloneDatabase(inject('postgresUrl'), 'seeded')
  workerLogs = []
  await moveTo(kyivInstant('2026-12-23', 12))
})

afterEach(async () => {
  await stopWorkers()
  await Promise.all(apis.map((api) => api.close()))
  apis = []
  await database.close()
})

async function moveTo(target: Date): Promise<void> {
  const clock = createClock(database.db, { offsetEnabled: true })
  await clock.setOffset(target.getTime() - later(clock.system(), 0).getTime())
}

async function api(url = redisUrl): Promise<TestApi> {
  const started = await startApi({ DATABASE_URL: database.url, REDIS_URL: url })
  apis.push(started)
  return started
}

function worker(): RunningWorker {
  const config = loadConfig({
    DATABASE_URL: database.url,
    REDIS_URL: redisUrl,
    CLOCK_OFFSET_ENABLED: 'true',
    DB_POOL_SIZE: '4',
  })
  const logger = createLogger('debug', {
    write: (line: string) => {
      workerLogs.push(JSON.parse(line) as Record<string, unknown>)
    },
  })
  const started = startWorker(config, logger)
  workers.push(started)
  return started
}

async function stopWorkers(): Promise<void> {
  await Promise.all(workers.map((running) => running.close()))
  workers = []
}

const eventually = (check: () => Promise<void> | void): Promise<void> =>
  vi.waitFor(check, { timeout: 30_000, interval: 50 })

const flushRedis = () => redis.executeCliCmd('FLUSHALL')

type Row = [string, string, string, string]
/** Payment number `n` is the same in every file; every tenth names no account. */
const paymentRow = (n: number): Row => [
  '10.12.2026',
  String(n + 1),
  `JOB-${String(n).padStart(3, '0')}`,
  n % 10 === 9 ? 'без номера' : `ЛС ${String((n % 40) + 1).padStart(4, '0')}`,
]
const fileOf = (from: number, to: number): string =>
  statement(...Array.from({ length: to - from }, (_, index) => paymentRow(from + index)))

async function upload(client: Client, content: string): Promise<string> {
  const answer = await client.post('/statements', { content })
  expect(answer.status).toBe(202)
  return (answer.body as { id: string }).id
}

/** Work only a newer version would know how to do. */
async function unknownJob(): Promise<string> {
  const id = randomUUID()
  await database.db.insert(schema.outbox).values({
    id,
    job: 'job.of-a-newer-version',
    key: `newer:${id}`,
    payload: { requestId: 'newer-job' },
    createdAt: kyivInstant('2026-12-23', 12),
  })
  return id
}

const uploadRows = () => database.db.select().from(schema.statementUploads)
const jobRows = () => database.db.select().from(schema.outbox)

const processed = (ids: readonly string[]) =>
  eventually(async () => {
    const rows = await uploadRows()
    for (const id of ids) {
      expect(rows.find((row) => row.id === id)?.status).toBe('processed')
    }
  })

/** What the tables held before the test: the seed has payments and notifications of its own. */
async function money() {
  const payments = await database.db.select().from(schema.payments)
  const allocations = await database.db.select().from(schema.paymentAllocations)
  const notifications = await database.db.select().from(schema.notifications)
  return {
    references: payments.map((row) => row.bankReference).filter((r) => r.startsWith('JOB-')),
    allocations,
    paid: notifications.filter((row) => row.kind === 'payment-received'),
  }
}
type Money = Awaited<ReturnType<typeof money>>

/** Payments 0..count-1 arrived once each, with one allocation and one notification where due. */
async function expectOnce(before: Money, count: number): Promise<void> {
  const after = await money()
  const recognised = count - Math.floor(count / 10)
  expect(after.references.toSorted()).toEqual(
    Array.from({ length: count }, (_, n) => paymentRow(n)[2]),
  )
  const made = after.allocations.length - before.allocations.length
  expect(made).toBe(recognised)
  expect(after.paid.length - before.paid.length).toBe(recognised)
  expect(new Set(after.paid.map((row) => row.dedupeKey)).size).toBe(after.paid.length)
}

/** Closes every copy first: a backend reports what it has seen at the latest when it goes. */
async function expectNoDeadlocks(): Promise<void> {
  await stopWorkers()
  await Promise.all(apis.map((running) => running.close()))
  apis = []
  await flushStatistics(database.db)
  await expect(deadlockCount(database.db)).resolves.toBe(0)
}

const expectAllDone = () =>
  eventually(async () => {
    const jobs = await jobRows()
    expect(jobs.filter((job) => job.finishedAt === null)).toEqual([])
    expect(jobs.filter((job) => job.failures > 0)).toEqual([])
  })

const imported = () => workerLogs.filter((line) => line.msg === 'statement imported')

describe('statements parsed by the workers', () => {
  it('counts identical and overlapping files sent at once to two copies once', async () => {
    const [first, second] = [await api(), await api()]
    const before = await money()
    worker()
    worker()
    const one = await first.signIn(SEED_ACCOUNTANT)
    const two = await second.signIn(SEED_ACCOUNTANT)
    const [a, again, b, c] = await Promise.all([
      upload(one, fileOf(0, 30)),
      upload(two, fileOf(0, 30)),
      upload(one, fileOf(20, 60)),
      upload(two, fileOf(40, 80)),
    ])
    expect(again).toBe(a)
    await processed([a, b, c])
    await expectAllDone()
    await expectOnce(before, 80)
    const rows = await uploadRows()
    expect(rows).toHaveLength(3)
    expect(rows.reduce((sum, row) => sum + (row.added ?? 0), 0)).toBe(80)
    expect(rows.reduce((sum, row) => sum + (row.duplicates ?? 0), 0)).toBe(30)
    await eventually(() => {
      expect(imported()).toHaveLength(3)
    })
    await expectNoDeadlocks()
  })

  it('loses nothing when one of two workers is stopped', async () => {
    const client = await (await api()).signIn(SEED_ACCOUNTANT)
    const before = await money()
    const stopped = worker()
    worker()
    await stopped.close()
    workers = workers.filter((running) => running !== stopped)
    const ids = [await upload(client, fileOf(0, 30)), await upload(client, fileOf(20, 50))]
    await processed(ids)
    await expectAllDone()
    await expectOnce(before, 50)
    await expectNoDeadlocks()
  })

  it('sends again what FLUSHALL removed before any worker saw it', async () => {
    const client = await (await api()).signIn(SEED_ACCOUNTANT)
    const before = await money()
    const ids = [await upload(client, fileOf(0, 30)), await upload(client, fileOf(20, 50))]
    await eventually(async () => {
      expect((await jobRows()).map((job) => job.attempts)).toEqual([1, 1])
    })
    await flushRedis()
    worker()
    worker()
    await processed(ids)
    await expectAllDone()
    for (const job of await jobRows()) expect(job.attempts).toBeGreaterThanOrEqual(2)
    await expectOnce(before, 50)
    await expectNoDeadlocks()
  })

  it('stays exactly once with FLUSHALL while the workers run', async () => {
    const client = await (await api()).signIn(SEED_ACCOUNTANT)
    const before = await money()
    worker()
    worker()
    const ids: string[] = []
    for (let from = 0; from < 100; from += 20) {
      ids.push(await upload(client, fileOf(from, from + 30)))
      await flushRedis()
    }
    await processed(ids)
    await expectAllDone()
    await expectOnce(before, 110)
    await expectNoDeadlocks()
  })

  it('ends a refused file as failed with its lines and does not send it again', async () => {
    const first = await api()
    const client = await first.signIn(SEED_ACCOUNTANT)
    worker()
    await processed([await upload(client, fileOf(0, 1))])
    const before = await money()
    const reused: Row = ['10.12.2026', '999', paymentRow(0)[2], 'ЛС 0001']
    const refused = await upload(client, statement(paymentRow(1), reused))
    await eventually(async () => {
      await expect(client.get(`/statements/${refused}`)).resolves.toMatchObject({
        body: { status: 'failed', errors: [{ line: 3, reason: 'conflicting-reference' }] },
      })
    })
    const refusedJob = async () =>
      (await jobRows()).find((job) => job.key === `statement:${refused}`)
    const job = await refusedJob()
    expect(job?.failedAt).not.toBeNull()
    expect(job).toMatchObject({ finishedAt: null, attempts: 1, failures: 0 })
    await expect(money()).resolves.toEqual(before)
    await processed([await upload(client, fileOf(2, 3))])
    // A job sent after it and then sent again: the lease of the refused one has passed too.
    const afterwards = await unknownJob()
    await eventually(async () => {
      const sent = (await jobRows()).find((row) => row.id === afterwards)
      expect(sent?.attempts).toBeGreaterThanOrEqual(2)
    })
    await expect(refusedJob()).resolves.toMatchObject({ attempts: 1, failures: 0 })
    expect(workerLogs.filter((line) => line.msg === 'job refused')).toHaveLength(1)
    expect(first.logs.filter((line) => Number(line.status) >= 500)).toEqual([])
  })

  it('leaves what this version cannot do unfinished, without failing or spinning', async () => {
    const first = await api()
    const client = await first.signIn(SEED_ACCOUNTANT)
    const now = kyivInstant('2026-12-23', 12)
    await database.db
      .insert(schema.tariffs)
      .values({ service: 'water_cold', validFrom: '2026-12-01', price: 1, requiredEngine: 99 })
    const newer = await enqueueJob(database.db, {
      job: 'period.calculate',
      key: 'period:2026-12',
      payload: { requestId: 'newer-rules', month: '2026-12' },
      now,
    })
    const unknown = await unknownJob()
    worker()
    const waiting = async () =>
      (await jobRows()).filter((job) => job.id === newer || job.id === unknown)
    // Each is offered again once per lease, and no more often.
    await eventually(async () => {
      for (const job of await waiting()) expect(job.attempts).toBeGreaterThanOrEqual(3)
    })
    await processed([await upload(client, fileOf(0, 10))])
    const jobs = await waiting()
    expect(jobs).toHaveLength(2)
    for (const job of jobs) {
      expect(job).toMatchObject({ finishedAt: null, failedAt: null, failures: 0 })
    }
    await expect(client.get('/periods')).resolves.toMatchObject({ status: 200 })
    expect(first.logs.filter((line) => Number(line.status) >= 500)).toEqual([])
    // The API first: a send it has not committed yet is not counted.
    await first.close()
    apis = []
    await stopWorkers()
    const offered = (await waiting()).reduce((sum, job) => sum + job.attempts, 0)
    const left = workerLogs.filter((line) => String(line.msg).endsWith('left waiting'))
    expect(left.length).toBeLessThanOrEqual(offered)
    expect(workerLogs.filter((line) => line.msg === 'job failed')).toEqual([])
  })

  it('traces one request id from the upload to the payment notifications', async () => {
    const first = await api()
    const client = await first.signIn(SEED_ACCOUNTANT)
    worker()
    const requestId = `trace-${randomUUID()}`
    const answer = await client.call(
      'POST',
      '/statements',
      { content: fileOf(0, 3) },
      { 'x-request-id': requestId },
    )
    expect(answer.status).toBe(202)
    const traced = (lines: Record<string, unknown>[], message: string) =>
      lines.filter((line) => line.requestId === requestId && line.msg === message)
    await eventually(() => {
      expect(traced(first.logs, 'request')).toHaveLength(1)
      expect(traced(workerLogs, 'statement imported')).toHaveLength(1)
      expect(traced(workerLogs, 'payment received notification')).toHaveLength(3)
    })
  })
})

describe('without Redis', () => {
  it('accepts a file and readings, and parses the file once Redis is there', async () => {
    const cut = await api('redis://127.0.0.1:1')
    const accountant = await cut.signIn(SEED_ACCOUNTANT)
    const before = await money()
    const id = await upload(accountant, fileOf(0, 10))

    const [account] = (await database.db.select().from(schema.accounts)).filter(
      (row) => row.number === '0001',
    )
    const owner = await cut.signIn(account?.userId ?? '')
    const meters = await owner.get('/account/meters')
    expect(meters.status).toBe(200)
    const [meter] = (
      meters.body as {
        meters: { meterId: string; previous: number; current: { value: number } | null }[]
      }
    ).meters
    const submitted = await owner.post('/account/readings', {
      readings: [
        {
          meterId: meter?.meterId,
          value: (meter?.current?.value ?? meter?.previous ?? 0) + 10,
          idempotencyKey: randomUUID(),
        },
      ],
    })
    expect(submitted.status).toBe(201)
    for (const path of ['/statements', `/statements/${id}`, '/payments/unallocated']) {
      await expect(accountant.get(path)).resolves.toMatchObject({ status: 200 })
    }
    await expect(owner.get('/notifications')).resolves.toMatchObject({ status: 200 })
    await expect(accountant.get(`/statements/${id}`)).resolves.toMatchObject({
      body: { status: 'pending' },
    })
    expect(cut.logs.filter((line) => Number(line.status) >= 500)).toEqual([])

    // Redis is back for a second copy; the cut one stays and must not hold the job back.
    await api()
    worker()
    await processed([id])
    await expectAllDone()
    await expectOnce(before, 10)
  })
})

/** Stands between the processes and Redis, so that the connection can be lost and come back. */
async function redisProxy() {
  const target = new URL(redisUrl)
  const open = new Set<Socket>()
  const server = createServer((client) => {
    const upstream = connect(Number(target.port), target.hostname)
    for (const socket of [client, upstream]) {
      open.add(socket)
      socket.on('error', () => undefined)
      socket.on('close', () => {
        open.delete(socket)
        client.destroy()
        upstream.destroy()
      })
    }
    client.pipe(upstream).pipe(client)
  })
  const listen = async (port: number) => {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
  }
  await listen(0)
  const { port } = server.address() as AddressInfo
  const cut = async () => {
    const closed = once(server, 'close')
    server.close()
    for (const socket of open) socket.destroy()
    await closed
  }
  return {
    url: `redis://127.0.0.1:${String(port)}${target.pathname}`,
    cut,
    restore: () => listen(port),
  }
}

describe('Redis lost while the processes run', () => {
  it('keeps serving and parses the file after the same processes reconnect', async () => {
    const proxy = await redisProxy()
    const serving = await api(proxy.url)
    const direct = redisUrl
    redisUrl = proxy.url
    worker()
    redisUrl = direct
    const accountant = await serving.signIn(SEED_ACCOUNTANT)
    const before = await money()
    await processed([await upload(accountant, fileOf(0, 3))])

    await proxy.cut()
    const id = await upload(accountant, fileOf(3, 6))
    await expect(accountant.get(`/statements/${id}`)).resolves.toMatchObject({
      status: 200,
      body: { status: 'pending' },
    })

    await proxy.restore()
    await processed([id])
    await expectAllDone()
    await expectOnce(before, 6)
    expect(serving.logs.filter((line) => Number(line.status) >= 500)).toEqual([])
    await stopWorkers()
    await serving.close()
    apis = []
    await proxy.cut()
  })
})

describe('a copy that waits for Redis', () => {
  it('holds no job while it waits, so another copy sends it', async () => {
    const now = later(createClock(database.db).system(), 0)
    await enqueueJob(database.db, {
      job: 'period.calculate',
      key: 'period:2026-12',
      payload: { requestId: 'waiting-copy', month: '2026-12' },
      now,
    })
    const cut = createJobQueue('redis://127.0.0.1:1', () => undefined)
    const healthy = createJobQueue(redisUrl, () => undefined)
    const release = Promise.withResolvers<undefined>()
    const waiting = dispatchJobs(
      database.db,
      { add: cut.add, holds: cut.holds, ready: () => release.promise.then(cut.ready) },
      { now, leaseMs: 1000 },
    )
    const refused = expect(waiting).rejects.toThrow()
    await expect(dispatchJobs(database.db, healthy, { now, leaseMs: 1000 })).resolves.toBe(1)
    release.resolve(undefined)
    await refused
    // Queue keys live under their own prefix and nowhere else.
    const index = String(scenario - 1)
    const { output } = await redis.exec(['redis-cli', '-n', index, '--raw', 'KEYS', '*'])
    const keys = output.split('\n').filter((key) => key !== '')
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.filter((key) => !key.startsWith(`${QUEUE_PREFIX}:`))).toEqual([])
    await Promise.all([cut.close(), healthy.close()])
  })
})

describe('a tick that cannot be run', () => {
  it('is refused without touching the job table', async () => {
    worker()
    const queue = createJobQueue(redisUrl, () => undefined)
    await queue.add('reminder.tick', {}, 'repeat-broken-tick')
    await eventually(() => {
      expect(workerLogs.filter((line) => line.msg === 'job refused')).toMatchObject([
        { job: 'reminder.tick', code: 'invalid-payload' },
      ])
    })
    await stopWorkers()
    await queue.close()
    expect(workerLogs.filter((line) => Number(line.level) >= 50)).toEqual([])
  })
})

describe('reading reminders', () => {
  const reminders = async (month: string) =>
    (await database.db.select().from(schema.notifications)).filter(
      (row) => row.kind === 'reading-reminder' && row.data.month === month,
    )

  /** The owner of each apartment on the 20th of the month. */
  async function owners(month: string): Promise<string[]> {
    const rows = await database.db.select().from(schema.accounts)
    const current = new Map<string, string>()
    for (const row of rows.toSorted((a, b) => (a.validFrom < b.validFrom ? -1 : 1))) {
      if (row.validFrom <= `${month}-20`) current.set(row.apartmentId, row.userId)
    }
    return [...current.values()].toSorted()
  }

  const expectOnePerOwner = async (month: string): Promise<void> => {
    const users = (await reminders(month)).map((row) => row.userId).toSorted()
    expect(users).toHaveLength(80)
    expect(users).toEqual(await owners(month))
  }

  /** Puts a tick into the queue and waits until a worker has finished it. */
  async function tick(): Promise<void> {
    const queue = createJobQueue(redisUrl, () => undefined)
    const id = randomUUID()
    await queue.add('reminder.tick', { requestId: 'test' }, id)
    await eventually(async () => {
      await expect(queue.holds(id)).resolves.toBe(false)
    })
    await queue.close()
  }

  it('writes one per current owner a month, not before the 20th at 09:00 Kyiv', async () => {
    await moveTo(later(kyivInstant('2027-01-20', 8), 30 * 60_000))
    await api()
    await api()
    worker()
    worker()
    await tick()
    await expect(reminders('2027-01')).resolves.toEqual([])

    await moveTo(kyivInstant('2027-01-20', 9))
    // Left to the schedule that the API keeps up.
    await eventually(() => expectOnePerOwner('2027-01'))
    await Promise.all([tick(), tick()])
    await expectOnePerOwner('2027-01')
    await expect(reminders('2027-02')).resolves.toEqual([])
    expect(workerLogs.filter((line) => line.msg === 'job failed')).toEqual([])
    await expectNoDeadlocks()
  })

  it('does everything once that piled up while both workers were down', async () => {
    const client = await (await api()).signIn(SEED_ACCOUNTANT)
    await api()
    const before = await money()
    const ids = [await upload(client, fileOf(0, 30)), await upload(client, fileOf(20, 50))]
    await enqueueJob(database.db, {
      job: 'period.calculate',
      key: 'period:2026-12',
      payload: { requestId: 'piled-up', month: '2026-12' },
      now: kyivInstant('2026-12-23', 12),
    })
    // Two months of reminders fall due with nobody to write them.
    await moveTo(later(kyivInstant('2027-02-20', 9), 30 * 60_000))
    await expect(reminders('2027-01')).resolves.toEqual([])

    worker()
    worker()
    await processed(ids)
    await expectAllDone()
    await eventually(() => expectOnePerOwner('2027-02'))
    await Promise.all([tick(), tick()])
    await expectOnePerOwner('2027-01')
    await expectOnePerOwner('2027-02')
    await expectOnce(before, 50)
    await eventually(() => {
      expect(workerLogs.filter((line) => line.msg === 'period calculated')).toHaveLength(1)
    })
    await expectNoDeadlocks()
  })
})
