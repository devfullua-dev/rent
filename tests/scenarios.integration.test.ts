import { startApi, SEED, setTime, type Answer, type Client, type TestApi } from '@kvartplata/api/testing'
import {
  createdSchema,
  myMetersSchema,
  periodDetailsSchema,
  problemSchema,
  receiptSchema,
  ROUTES,
  type Role,
  type RouteContract,
  type RouteName,
} from '@kvartplata/contracts'
import {
  allocatePayment,
  calculatePeriod,
  closePeriod,
  correctHeatReading,
  correctReading,
  decideReading,
  enqueueJob,
  ensurePeriods,
  failJob,
  processStatement,
  rejectStatement,
  reverseAllocation,
  saveHeatReading,
  schema,
  SEED_ACCOUNTANT,
  seedManager,
  submitStatement,
  submitWaterReadings,
  unallocatedPayments,
  type Database,
} from '@kvartplata/db'
import {
  accountOf,
  ACCOUNTANT,
  apartmentOf,
  cloneDatabase,
  createWorld,
  deadlockCount,
  flushStatistics,
  HOUSE,
  id,
  MANAGER,
  meterOf,
  read,
  startRedis,
  statement,
  type TestDatabase,
} from '@kvartplata/db/testing'
import { kyivInstant } from '@kvartplata/domain'
import { loadConfig, startWorker, type RunningWorker } from '@kvartplata/worker'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest'

// A worker takes whatever is queued, so this file has a Redis of its own, one index per database.
let redis: Awaited<ReturnType<typeof startRedis>>
beforeAll(async () => {
  redis = await startRedis()
})
afterAll(async () => {
  await redis.stop()
})

interface System {
  database: TestDatabase
  api: TestApi
  worker: RunningWorker | null
  stop: () => Promise<void>
}

async function startSystem(
  template: 'migrated' | 'seeded',
  index: number,
  options: { worker: boolean },
): Promise<System> {
  const database = await cloneDatabase(inject('postgresUrl'), template)
  const environment = {
    DATABASE_URL: database.url,
    REDIS_URL: `${redis.getConnectionUrl()}/${String(index)}`,
  }
  const api = await startApi(environment)
  const worker = options.worker
    ? startWorker(
        loadConfig({ ...environment, CLOCK_OFFSET_ENABLED: 'true', LOG_LEVEL: 'silent' }),
      )
    : null
  let running = true
  const system: System = {
    database,
    api,
    worker,
    stop: async () => {
      if (!running) return
      running = false
      await api.close()
      await worker?.close()
    },
  }
  return system
}

async function dispose(system: System): Promise<void> {
  await system.stop()
  await system.database.close()
}

const WAIT = { timeout: 60_000, interval: 100 }

const detailsOf = async (accountant: Client, month: string) => {
  const answer = await accountant.get(`/periods/${month}`)
  expect(answer.status).toBe(200)
  return periodDetailsSchema.parse(answer.body)
}

/** Asks for a calculation and waits until the worker has stored it. */
async function calculate(accountant: Client, month: string): Promise<void> {
  await expect(accountant.post(`/periods/${month}/calculation`)).resolves.toMatchObject({
    status: 202,
  })
  await vi.waitFor(async () => {
    const { period } = await detailsOf(accountant, month)
    expect(period.calculation).toBeNull()
    expect(period.draft).toMatchObject({ stale: false })
  }, WAIT)
}

async function close(accountant: Client, month: string): Promise<void> {
  await expect(accountant.post(`/periods/${month}/closing`)).resolves.toMatchObject({
    status: 200,
  })
}

const receiptOf = async (client: Client, account: string, month: string) => {
  const answer = await client.get(`/receipts/${accountOf(account)}/${month}`)
  expect(answer.status).toBe(200)
  return receiptSchema.parse(answer.body)
}

/** The two-flat world of the billing tests, with its manager put in charge of the house. */
async function startWorld(index: number) {
  const system = await startSystem('migrated', index, { worker: true })
  const { db } = system.database
  await createWorld(db)
  await db.insert(schema.houseManagers).values({ houseId: HOUSE, userId: MANAGER })
  return { ...system, db }
}

describe('a correction of a closed period', () => {
  let system: Awaited<ReturnType<typeof startWorld>>

  beforeAll(async () => {
    system = await startWorld(1)
  })
  afterAll(async () => {
    await dispose(system)
  })

  it('leaves the closed receipt as it is and bills the difference in the open one', async () => {
    const { db, database, api } = system
    await read(db, '2027-01', { one: 5000, two: 3000 })
    await setTime(database, kyivInstant('2027-02-01', 10))
    const accountant = await api.signIn(ACCOUNTANT)
    await calculate(accountant, '2027-01')
    await close(accountant, '2027-01')
    const path = `/receipts/${accountOf('0001')}/2027-01`
    const before = JSON.stringify((await accountant.get(path)).body)
    const rows = async () =>
      (await db.select().from(schema.receipts)).sort((a, b) => (a.id < b.id ? -1 : 1))
    const stored = await rows()

    await read(db, '2027-02', { one: 8000, two: 6000 })
    await setTime(database, kyivInstant('2027-02-23', 10))
    const manager = await api.signIn(MANAGER)
    const corrected = await manager.post('/corrections/reading', {
      meterId: meterOf('one'),
      month: '2027-01',
      value: 4000,
      reason: 'misread',
      idempotencyKey: randomUUID(),
    })
    expect(corrected.status).toBe(201)
    const correction = createdSchema.parse(corrected.body).id
    await calculate(accountant, '2027-02')

    expect(JSON.stringify((await accountant.get(path)).body)).toBe(before)
    await expect(rows()).resolves.toEqual(stored)
    const open = await receiptOf(accountant, '0001', '2027-02')
    // One cubic metre less at 30.00.
    expect(open.lines.filter((line) => line.type === 'recalculation')).toEqual([
      {
        type: 'recalculation',
        subject: 'water_cold',
        month: '2027-01',
        amount: -3000,
        references: [correction],
      },
    ])
  })
})

describe('a new owner on the 17th with a tariff changed on the 10th', () => {
  let system: Awaited<ReturnType<typeof startWorld>>

  beforeAll(async () => {
    system = await startWorld(2)
  })
  afterAll(async () => {
    await dispose(system)
  })

  it('splits the month between the two accounts to the kopiyka', async () => {
    const { db, database, api } = system
    const rule = { validFrom: '2027-01-10', requiredEngine: 1 }
    await db.insert(schema.tariffs).values([
      { ...rule, service: 'maintenance', price: 1200 },
      { ...rule, service: 'water_cold', price: 3600 },
    ])
    await read(db, '2027-01', { one: 5000, two: 3000 })
    await setTime(database, kyivInstant('2027-01-23', 10))
    const manager = await api.signIn(MANAGER)
    const changed = await manager.post('/corrections/owner', {
      apartmentId: apartmentOf('one'),
      ownerId: id('newcomer'),
      accountNumber: '0003',
      validFrom: '2027-01-17',
      reason: 'sold',
      idempotencyKey: randomUUID(),
    })
    expect(changed.status).toBe(201)
    await setTime(database, kyivInstant('2027-02-01', 10))
    const accountant = await api.signIn(ACCOUNTANT)
    await calculate(accountant, '2027-01')
    await close(accountant, '2027-01')

    // Flat of 50.00 m², 2 residents, 5 m³ of cold water. Old prices on days 1-9, new on 10-31;
    // the old owner holds days 1-16, the new one 17-31.
    // Maintenance: 50 × (9×9.00 + 22×12.00) / 31 = 556.45; shares 16500:18000 -> 266.13 + 290.32.
    // Cold water:   5 × (9×30.00 + 22×36.00) / 31 = 171.29; shares 52200:54000 ->  84.19 +  87.10.
    // Waste:        2 × 30.00 = 60.00; 16 and 15 days of 31 -> 30.97 + 29.03.
    const amounts = async (account: string) => {
      const receipt = await receiptOf(accountant, account, '2027-01')
      expect(receipt.openingDebt).toBe(0)
      const byService = Object.fromEntries(
        receipt.lines.map((line) => [line.service ?? line.type, line.amount]),
      )
      return { total: receipt.total, byService }
    }
    await expect(amounts('0001')).resolves.toEqual({
      total: 38_129,
      byService: { maintenance: 26_613, water_cold: 8419, water_hot: 0, waste: 3097 },
    })
    await expect(amounts('0003')).resolves.toEqual({
      total: 40_645,
      byService: { maintenance: 29_032, water_cold: 8710, water_hot: 0, waste: 2903 },
    })
    const newcomer = await api.signIn(id('newcomer'))
    await expect(receiptOf(newcomer, '0003', '2027-01')).resolves.toMatchObject({ total: 40_645 })
  })
})

type GetRoute = {
  [Name in RouteName]: (typeof ROUTES)[Name]['method'] extends 'get' ? Name : never
}[RouteName]

interface Persona {
  client: Client
  userId: string
  role: Role | null
  /** The house a manager runs. */
  houseId?: string
}

/** A path and the status each persona must get for it. */
interface Case {
  path: string
  status: (persona: Persona) => number
}

const contractOf = (name: GetRoute): RouteContract => ROUTES[name]

/** What the access list of the route says, and `granted` for those it lets in. */
const byRole =
  (name: GetRoute, granted: (persona: Persona) => number = () => 200) =>
  (persona: Persona): number => {
    const { access } = contractOf(name)
    if (access === 'public') return 200
    if (persona.role === null) return 401
    return access.includes(persona.role) ? granted(persona) : 403
  }

async function assertMatrix(
  cases: Record<GetRoute, readonly Case[]>,
  personas: Record<string, Persona>,
): Promise<void> {
  const routes = Object.entries(ROUTES).filter(([, route]) => route.method === 'get')
  expect(Object.keys(cases).sort()).toEqual(routes.map(([name]) => name).sort())
  const wrong: string[] = []
  for (const [name, list] of Object.entries(cases) as [GetRoute, readonly Case[]][]) {
    expect(list.length).toBeGreaterThan(0)
    for (const { path, status } of list) {
      for (const [who, persona] of Object.entries(personas)) {
        const answer: Answer = await persona.client.get(path)
        const expected = status(persona)
        const contract = answer.status < 300 ? contractOf(name).response.schema : problemSchema
        const passes = contract?.safeParse(answer.body).success ?? true
        if (answer.status !== expected || !passes) {
          wrong.push(
            `${who} ${path}: ${String(answer.status)}, expected ${String(expected)}` +
              (passes ? '' : ', breaks its contract'),
          )
        }
      }
    }
  }
  expect(wrong).toEqual([])
}

const PUBLIC_AND_OWN = ['health', 'listUsers', 'currentUser', 'notifications'] as const

/** The routes that look the same in every state. */
const plain = () =>
  Object.fromEntries(
    PUBLIC_AND_OWN.map((name) => [name, [{ path: ROUTES[name].path, status: byRole(name) }]]),
  ) as Record<(typeof PUBLIC_AND_OWN)[number], Case[]>

const listOf = (name: GetRoute, granted?: (persona: Persona) => number): Case[] => [
  { path: ROUTES[name].path, status: byRole(name, granted) },
]

describe('every GET route of a system without periods', () => {
  let system: System

  beforeAll(async () => {
    system = await startSystem('migrated', 3, { worker: false })
  })
  afterAll(async () => {
    await dispose(system)
  })

  it('answers each role below 500 and by its contract', async () => {
    const { database, api } = system
    const roles = ['owner', 'manager', 'accountant'] as const
    await database.db
      .insert(schema.users)
      .values(roles.map((role) => ({ id: id(role), name: role, role, locale: 'uk' as const })))
    const personas: Record<string, Persona> = {
      anonymous: { client: api.anonymous, userId: '', role: null },
    }
    for (const role of roles) {
      personas[role] = { client: await api.signIn(id(role)), userId: id(role), role }
    }
    const missing = randomUUID()
    const nothing = (name: GetRoute, path: string): Case[] => [
      { path, status: byRole(name, () => 404) },
    ]
    await assertMatrix(
      {
        ...plain(),
        myAccounts: listOf('myAccounts'),
        // Without rules there is no submission window to tell.
        myMeters: listOf('myMeters', () => 409),
        myReceipts: listOf('myReceipts'),
        myPayments: listOf('myPayments'),
        receipt: nothing('receipt', `/receipts/${missing}/2027-01`),
        houses: listOf('houses'),
        house: nothing('house', `/houses/${missing}`),
        anomalies: nothing('anomalies', `/houses/${missing}/anomalies`),
        heatReadings: nothing('heatReadings', `/houses/${missing}/heat`),
        corrections: nothing('corrections', `/houses/${missing}/corrections`),
        periods: listOf('periods'),
        period: nothing('period', '/periods/2027-01'),
        statements: listOf('statements'),
        statement: nothing('statement', `/statements/${missing}`),
        unallocatedPayments: listOf('unallocatedPayments'),
        allocations: listOf('allocations'),
      },
      personas,
    )
  })
})

/** The newest accepted value of a seeded meter up to a month. */
async function shown({ db }: Database, serial: string, month: string): Promise<number> {
  const [row] = (await db.select().from(schema.waterReadings))
    .filter(
      (item) =>
        item.meterId === SEED.meter(serial) && item.month <= month && item.status === 'accepted',
    )
    .sort((a, b) => b.month.localeCompare(a.month) || b.version - a.version)
  if (!row) throw new Error(`the seed has no reading of ${serial} in ${month}`)
  return row.value
}

/** Takes away what keeps December of the seed from being closed. */
async function settleDecember({ db }: Database): Promise<void> {
  const now = kyivInstant('2027-01-05', 12)
  const pending = (await db.select().from(schema.waterReadings)).filter(
    (row) => row.status === 'pending',
  )
  for (const { id: readingId } of pending) {
    await decideReading(db, { readingId, decision: 'rejected', userId: seedManager(1), now })
  }
  for (const [index, payment] of (await unallocatedPayments(db)).entries()) {
    const half = Math.floor(payment.rest / 2)
    // The first one is split between two accounts.
    const parts =
      index === 0
        ? [
            { accountId: SEED.account('0001'), amount: half },
            { accountId: SEED.account('0002'), amount: payment.rest - half },
          ]
        : [{ accountId: SEED.account('0001'), amount: payment.rest }]
    await allocatePayment(db, {
      paymentId: payment.id,
      parts,
      userId: SEED_ACCOUNTANT,
      now,
      idempotencyKey: randomUUID(),
    })
  }
}

/**
 * Puts every kind of thing into every status: December is closed with an applied correction,
 * January has a failed calculation and a draft the data has outgrown, February has neither.
 */
async function everyState(database: Database): Promise<void> {
  const { db } = database
  await settleDecember(database)
  const fix = async (serial: string, month: string) =>
    correctReading(db, {
      meterId: SEED.meter(serial),
      month,
      value: (await shown(database, serial, month)) - 1,
      reason: 'misread',
      userId: seedManager(1),
      now: kyivInstant('2027-01-06', 12),
      idempotencyKey: randomUUID(),
    })
  await fix('C-0001', '2026-11')
  const closing = kyivInstant('2027-01-06', 13)
  await calculatePeriod(db, '2026-12', closing)
  await closePeriod(db, { month: '2026-12', userId: SEED_ACCOUNTANT, now: closing })

  const window = kyivInstant('2027-01-22', 12)
  await ensurePeriods(db, window)
  const submit = async (serial: string, above: number) => {
    const [reading] = await submitWaterReadings(
      db,
      [
        {
          meterId: SEED.meter(serial),
          value: (await shown(database, serial, '2026-12')) + above,
          userId: SEED.user(serial.slice(2)),
          idempotencyKey: randomUUID(),
        },
      ],
      window,
    )
    return reading
  }
  await expect(submit('C-0001', 3000)).resolves.toMatchObject({ status: 'accepted' })
  await expect(submit('C-0002', 60_000)).resolves.toMatchObject({ status: 'pending' })
  const rejected = await submit('C-0004', 60_000)
  expect(rejected?.status).toBe('pending')
  await decideReading(db, {
    readingId: rejected?.id ?? '',
    decision: 'rejected',
    userId: seedManager(1),
    now: window,
  })
  for (const house of [1, 2]) {
    const heat = { houseId: SEED.house(house), month: '2027-01', consumption: 20_000 }
    await saveHeatReading(db, heat)
  }
  await calculatePeriod(db, '2027-01', window)
  await fix('C-0003', '2026-12')
  // The one correction of a whole house: it has no apartment.
  await correctHeatReading(db, {
    houseId: SEED.house(1),
    month: '2026-12',
    consumption: 19_000,
    reason: 'misread',
    userId: seedManager(1),
    now: window,
    idempotencyKey: randomUUID(),
  })

  const [given] = (await db.select().from(schema.paymentAllocations))
    .filter((row) => row.amount > 0 && row.reversesId === null)
    .sort((a, b) => a.id.localeCompare(b.id))
  await reverseAllocation(db, {
    allocationId: given?.id ?? '',
    reason: 'wrong account',
    userId: SEED_ACCOUNTANT,
    now: window,
  })
  const upload = (reference: string) =>
    submitStatement(db, {
      content: statement(['10.01.2027', '1,00', reference, 'ЛС 0001']),
      userId: SEED_ACCOUNTANT,
      requestId: 'state-matrix',
      now: window,
    })
  const processed = await upload('STATE-1')
  await db.transaction((tx) => processStatement(tx, processed.id, window))
  const refused = await upload('STATE-2')
  await db.transaction((tx) =>
    rejectStatement(tx, refused.id, [{ line: 2, reason: 'conflicting-reference' }]),
  )
  await upload('STATE-3')

  const february = kyivInstant('2027-02-02', 12)
  await ensurePeriods(db, february)
  const ask = (month: string) =>
    enqueueJob(db, {
      job: 'period.calculate',
      key: `period:${month}`,
      payload: { requestId: 'state-matrix', month },
      now: february,
    })
  await ask('2027-02')
  await failJob(db, { id: await ask('2027-01'), error: 'no-history', now: february })
  await setTime(database, february)
}

/** An empty list passes every contract, so the states are looked at before the routes are. */
async function expectEveryState(db: Database['db']): Promise<void> {
  const readings = await db.select().from(schema.waterReadings)
  expect(new Set(readings.map((row) => row.status))).toEqual(
    new Set(['accepted', 'pending', 'rejected']),
  )
  const meters = await db.select().from(schema.waterMeters)
  expect(meters.some((row) => row.removedOn !== null)).toBe(true)
  const receipts = await db.select().from(schema.receipts)
  expect(receipts.some((row) => JSON.stringify(row.lines).includes('"estimated":true'))).toBe(true)
  const allocations = await db.select().from(schema.paymentAllocations)
  const given = allocations.filter((row) => row.amount > 0)
  expect(new Set(given.map((row) => row.paymentId)).size).toBeLessThan(given.length)
  expect(allocations.some((row) => row.reversesId !== null)).toBe(true)
  await expect(unallocatedPayments(db)).resolves.not.toEqual([])
  const corrections = await db.select().from(schema.corrections)
  const applied = await db.select().from(schema.appliedCorrections)
  expect(applied.length).toBeGreaterThan(0)
  expect(corrections.length).toBeGreaterThan(applied.length)
  expect(corrections.some((row) => row.apartmentId === null)).toBe(true)
}

describe('every GET route of a system in use', () => {
  let system: System

  beforeAll(async () => {
    system = await startSystem('seeded', 4, { worker: false })
    await everyState(system.database)
  })
  afterAll(async () => {
    await dispose(system)
  })

  it('answers each role below 500 and by its contract', async () => {
    const { database, api } = system
    const { db } = database
    const accounts = (await db.select().from(schema.accounts)).sort((a, b) =>
      a.validFrom < b.validFrom ? -1 : 1,
    )
    const apartments = await db.select().from(schema.apartments)
    const houseOf = (apartmentId: string): string =>
      apartments.find((row) => row.id === apartmentId)?.houseId ?? ''
    const accountById = (accountId: string) => {
      const row = accounts.find((item) => item.id === accountId)
      if (!row) throw new Error('no such account')
      return row
    }
    const current = accountById(SEED.account('0001'))
    const newer = accounts.find((row) =>
      accounts.some(
        (old) => old.apartmentId === row.apartmentId && old.validFrom < row.validFrom,
      ),
    )
    const former = accounts.find((row) => row.apartmentId === newer?.apartmentId)
    if (!newer || !former) throw new Error('the seed has no change of owner')

    const persona = async (userId: string, role: Role, houseId?: string): Promise<Persona> => ({
      client: await api.signIn(userId),
      userId,
      role,
      ...(houseId !== undefined && { houseId }),
    })
    const personas: Record<string, Persona> = {
      anonymous: { client: api.anonymous, userId: '', role: null },
      owner: await persona(current.userId, 'owner'),
      formerOwner: await persona(former.userId, 'owner'),
      newOwner: await persona(newer.userId, 'owner'),
      manager1: await persona(seedManager(1), 'manager', SEED.house(1)),
      manager2: await persona(seedManager(2), 'manager', SEED.house(2)),
      accountant: await persona(SEED_ACCOUNTANT, 'accountant'),
      pendingOwner: await persona(SEED.user('0002'), 'owner'),
      rejectedOwner: await persona(SEED.user('0004'), 'owner'),
    }
    const meters = await db.select().from(schema.waterMeters)
    const replaced = meters.find((meter) => meter.removedOn !== null)
    // Accounts are in the order they started: the last one holds the apartment now.
    const holder = accounts.filter((row) => row.apartmentId === replaced?.apartmentId).at(-1)
    if (!holder) throw new Error('the seed has no replaced meter')
    personas.newMeterOwner = await persona(holder.userId, 'owner')

    const receipt = (
      account: typeof current,
      month: string,
      kind: 'closed' | 'draft' | 'none',
    ): Case => ({
      path: `/receipts/${account.id}/${month}`,
      status: byRole('receipt', (who) => {
        const theirs =
          who.role === 'accountant' ||
          who.userId === account.userId ||
          who.houseId === houseOf(account.apartmentId)
        if (!theirs) return 403
        if (kind === 'none') return 404
        return kind === 'closed' || who.role === 'accountant' ? 200 : 404
      }),
    })
    const ofHouse = (name: GetRoute, suffix: string): Case[] =>
      [1, 2].map((house) => ({
        path: `/houses/${SEED.house(house)}${suffix}`,
        status: byRole(name, (who) => (who.houseId === SEED.house(house) ? 200 : 403)),
      }))
    const periodOf = (month: string): Case => ({
      path: `/periods/${month}`,
      status: byRole('period'),
    })
    const uploads = await db.select().from(schema.statementUploads)
    expect(new Set(uploads.map((row) => row.status))).toEqual(
      new Set(['pending', 'processed', 'failed']),
    )

    // The states the matrix is about are really there.
    const accountant = personas.accountant?.client ?? api.anonymous
    await expect(detailsOf(accountant, '2027-01')).resolves.toMatchObject({
      period: { draft: { stale: true }, calculation: { status: 'failed' } },
    })
    await expect(detailsOf(accountant, '2027-02')).resolves.toMatchObject({
      period: { draft: null, calculation: { status: 'queued' } },
    })
    await expect(detailsOf(accountant, '2026-12')).resolves.toMatchObject({
      period: { status: 'closed' },
    })

    await expectEveryState(db)
    const cases: Record<GetRoute, readonly Case[]> = {
        ...plain(),
        myAccounts: listOf('myAccounts'),
        myMeters: listOf('myMeters'),
        myReceipts: listOf('myReceipts'),
        myPayments: listOf('myPayments'),
        receipt: [
          receipt(current, '2026-11', 'closed'),
          receipt(current, '2027-01', 'draft'),
          receipt(current, '2027-02', 'none'),
          receipt(former, '2026-01', 'closed'),
          receipt(newer, '2026-12', 'closed'),
          {
            path: `/receipts/${randomUUID()}/2026-11`,
            status: byRole('receipt', () => 404),
          },
        ],
        houses: listOf('houses'),
        house: ofHouse('house', ''),
        anomalies: ofHouse('anomalies', '/anomalies'),
        heatReadings: ofHouse('heatReadings', '/heat'),
        corrections: ofHouse('corrections', '/corrections'),
        periods: listOf('periods'),
        period: ['2026-01', '2026-12', '2027-01', '2027-02'].map(periodOf),
        statements: listOf('statements'),
        statement: uploads.map((row) => ({
          path: `/statements/${row.id}`,
          status: byRole('statement'),
        })),
        unallocatedPayments: listOf('unallocatedPayments'),
        allocations: listOf('allocations'),
    }
    await assertMatrix(cases, personas)

    // Again inside January's window, where owners see the readings of the current month.
    await setTime(database, kyivInstant('2027-01-22', 13))
    for (const [who, status] of [
      ['owner', 'accepted'],
      ['pendingOwner', 'pending'],
      ['rejectedOwner', 'rejected'],
    ] as const) {
      const answer = await personas[who]?.client.get('/account/meters')
      const { meters: own } = myMetersSchema.parse(answer?.body)
      expect(own.map((meter) => meter.current?.status)).toContain(status)
    }
    await assertMatrix(cases, personas)
  })
})

describe('closing while readings, corrections and statements arrive', () => {
  let system: System

  beforeAll(async () => {
    system = await startSystem('seeded', 5, { worker: true })
  })
  afterAll(async () => {
    await dispose(system)
  })

  it('ends closed, without a deadlock, a 5xx or a job that failed', async () => {
    const { database, api } = system
    await settleDecember(database)
    await setTime(database, kyivInstant('2027-01-22', 12))
    const accountant = await api.signIn(SEED_ACCOUNTANT)
    const manager = await api.signIn(seedManager(1))
    const owner = await api.signIn(SEED.user('0001'))
    const last = {
      cold: await shown(database, 'C-0001', '2026-12'),
      hot: await shown(database, 'H-0001', '2026-12'),
      corrected: await shown(database, 'C-0002', '2026-11'),
    }
    const answers: { what: string; status: number }[] = []
    const note = (what: string) => (answer: Answer) => {
      answers.push({ what, status: answer.status })
    }
    const ROUNDS = 5
    for (let round = 1; round <= ROUNDS; round += 1) {
      const readings = {
        readings: [
          { meterId: SEED.meter('C-0001'), value: last.cold + 2000 + round },
          { meterId: SEED.meter('H-0001'), value: last.hot + 2000 + round },
        ].map((reading) => ({ ...reading, idempotencyKey: randomUUID() })),
      }
      const correction = {
        meterId: SEED.meter('C-0002'),
        month: '2026-11',
        value: last.corrected - round,
        reason: 'misread',
        idempotencyKey: randomUUID(),
      }
      // Two files that share their payments, listed the other way round.
      const shared: Parameters<typeof statement> = [
        ['10.01.2027', '10,00', `PAR-${String(round)}-1`, 'ЛС 0003'],
        ['11.01.2027', '20,00', `PAR-${String(round)}-2`, 'ЛС 0004'],
      ]
      const files = [shared, [...shared].reverse()].map((rows, index) => ({
        content: statement(...rows, [
          '12.01.2027',
          '5,00',
          `PAR-${String(round)}-own-${String(index)}`,
          'ЛС 0005',
        ]),
      }))
      // Readings and the correction go twice with one key: a repeat racing its original.
      const submit = () => owner.post('/account/readings', readings).then(note('submit'))
      const correct = () => manager.post('/corrections/reading', correction).then(note('correct'))
      await Promise.all([
        accountant.post('/periods/2026-12/calculation').then(note('calculate')),
        accountant.post('/periods/2026-12/closing').then(note('close')),
        submit(),
        submit(),
        correct(),
        correct(),
        ...files.map((file) => accountant.post('/statements', file).then(note('upload'))),
        accountant.get('/periods/2026-12').then(note('details')),
      ])
    }
    const allowed: Record<string, number[]> = {
      calculate: [202, 409],
      close: [200, 409],
      submit: [201],
      correct: [201],
      upload: [202],
      details: [200],
    }
    expect(answers.filter(({ what, status }) => !allowed[what]?.includes(status))).toEqual([])

    await vi.waitFor(async () => {
      await accountant.post('/periods/2026-12/calculation')
      await expect(accountant.post('/periods/2026-12/closing')).resolves.toMatchObject({
        status: 200,
      })
    }, WAIT)
    const jobs = () => database.db.select().from(schema.outbox)
    await vi.waitFor(async () => {
      const waiting = (await jobs()).filter(
        (job) => job.finishedAt === null && job.failedAt === null,
      )
      expect(waiting).toEqual([])
    }, WAIT)
    // The one refusal to expect: a calculation that was still queued when the period closed.
    const wrong = (await jobs()).filter(
      (job) =>
        job.failures > 0 ||
        (job.failedAt !== null && !(job.job === 'period.calculate' && job.error === 'conflict')),
    )
    expect(wrong).toEqual([])
    // Each repeat added nothing, and each shared payment came in once.
    const stored = await database.db.select().from(schema.waterReadings)
    expect(
      stored.filter((row) => row.meterId === SEED.meter('C-0001') && row.month === '2027-01'),
    ).toHaveLength(ROUNDS)
    const corrections = (await database.db.select().from(schema.corrections)).filter(
      (row) => row.reason === 'misread',
    )
    expect(corrections).toHaveLength(ROUNDS)
    const payments = await database.db.select().from(schema.payments)
    expect(payments.filter((row) => row.bankReference.startsWith('PAR-'))).toHaveLength(4 * ROUNDS)
    // Closed sessions have reported their statistics.
    await system.stop()
    await flushStatistics(database.db)
    await expect(deadlockCount(database.db)).resolves.toBe(0)
  })
})
