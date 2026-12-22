import { SEED, setTime, startApi, type Client, type TestApi } from '@kvartplata/api/testing'
import type { AccountView } from '@kvartplata/contracts'
import {
  allocatePayment,
  calculatePeriod,
  changeOwner,
  correctApartmentFacts,
  importStatement,
  schema,
  SEED_ACCOUNTANT,
  seedManager,
} from '@kvartplata/db'
import { cloneDatabase, statement, type TestDatabase } from '@kvartplata/db/testing'
import { kyivInstant } from '@kvartplata/domain'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'

let api: TestApi
let database: TestDatabase

beforeAll(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'seeded')
  api = await startApi({ DATABASE_URL: database.url, REDIS_URL: `${inject('redisUrl')}/1` })
})
afterAll(async () => {
  await api.close()
  await database.close()
})

const at = (date: string): Promise<void> => setTime(database, kyivInstant(date, 12))
const owner = (account: string): Promise<Client> => api.signIn(SEED.user(account))

interface Meter {
  meterId: string
  accountId: string
  service: string
  serial: string
  previous: number
  current: { value: number; status: string } | null
}

async function metersOf(client: Client) {
  const answer = await client.get('/account/meters')
  expect(answer.status).toBe(200)
  return answer.body as { window: { open: boolean; month: string }; meters: Meter[] }
}

async function accountOf(client: Client, number: string): Promise<AccountView> {
  const answer = await client.get('/account')
  expect(answer.status).toBe(200)
  const found = (answer.body as { accounts: AccountView[] }).accounts.find(
    (item) => item.number === number,
  )
  if (!found) throw new Error(`no account ${number}`)
  return found
}

const readingsOf = async (serial: string) =>
  (await database.db.select().from(schema.waterReadings)).filter(
    (row) => row.meterId === SEED.meter(serial),
  )

/** A submission a little above the last accepted value, so that it is not anomalous. */
async function nextValue(client: Client, serial: string, key = randomUUID()) {
  const meter = (await metersOf(client)).meters.find((item) => item.serial === serial)
  if (!meter) throw new Error(`no meter ${serial}`)
  return { meterId: meter.meterId, value: meter.previous + 1000, idempotencyKey: key }
}

describe('what an owner reads', () => {
  it('shows the last closed receipt, the money since and the stored draft', async () => {
    await at('2026-12-22')
    const client = await owner('0001')
    const before = await accountOf(client, '0001')
    const receipts = await database.db.select().from(schema.receipts)
    const last = receipts.find(
      (row) => row.accountId === SEED.account('0001') && row.month === '2026-11',
    )
    expect(before).toMatchObject({
      current: true,
      apartment: 1,
      billed: { month: '2026-11', total: last?.total },
      balance: (last?.total ?? 0) - before.paidSince,
    })
    expect(before.draft).toMatchObject({ month: '2026-12', stale: false })

    const now = kyivInstant('2026-12-22', 10)
    await importStatement(database.db, {
      text: statement(['21.12.2026', '12,34', 'TEST-ACCOUNT-1', 'ЛС 0001']),
      userId: SEED_ACCOUNTANT,
      now,
    })
    const after = await accountOf(client, '0001')
    expect(after.paidSince).toBe(before.paidSince + 1234)
    expect(after.balance).toBe(before.balance - 1234)
    expect(after.draft?.stale).toBe(true)

    const paid = (await client.get('/account/payments')).body as {
      payments: { reference: string; amount: number; accountId: string }[]
    }
    expect(paid.payments[0]).toMatchObject({ reference: 'TEST-ACCOUNT-1', amount: 1234 })
    expect(paid.payments.every((row) => row.accountId === SEED.account('0001'))).toBe(true)

    const listed = (await client.get('/account/receipts')).body as {
      receipts: { month: string; accountId: string }[]
    }
    expect(listed.receipts).toHaveLength(12)
    expect(listed.receipts[0]?.month).toBe('2026-11')
    expect(listed.receipts.every((row) => row.accountId === SEED.account('0001'))).toBe(true)
  })

  it('takes every figure from the stored rows', async () => {
    await at('2026-12-22')
    const sum = (rows: { amount: number }[]) => rows.reduce((total, row) => total + row.amount, 0)
    const penaltyOf = (lines: { type: string; amount: number }[]) =>
      sum(lines.filter((line) => line.type === 'penalty'))
    const last = (await database.db.select().from(schema.receipts)).find(
      (row) => row.month === '2026-11' && penaltyOf(row.lines) > 0,
    )
    const account = (await database.db.select().from(schema.accounts)).find(
      (row) => row.id === last?.accountId,
    )
    if (!last || !account) throw new Error('the seed has no penalty')
    const shown = new Set(
      (await database.db.select().from(schema.receiptPayments)).map((row) => row.allocationId),
    )
    const paidSince = sum(
      (await database.db.select().from(schema.paymentAllocations)).filter(
        (row) => row.accountId === account.id && !shown.has(row.id),
      ),
    )
    const draft = (await database.db.select().from(schema.draftReceipts)).find(
      (row) => row.month === '2026-12' && row.accountId === account.id,
    )

    const view = await accountOf(await api.signIn(account.userId), account.number)

    expect(view.billed).toEqual({
      month: '2026-11',
      total: last.total,
      penalty: penaltyOf(last.lines),
    })
    expect(view.paidSince).toBe(paidSince)
    expect(view.balance).toBe(last.total - paidSince)
    expect(view.draft).toMatchObject({
      total: draft?.total,
      penalty: penaltyOf(draft?.lines ?? []),
    })
  })

  it('keeps receipts of a former owner and gives the meters to the new one', async () => {
    await at('2026-12-22')
    const former = await owner('0005')
    await expect(accountOf(former, '0005')).resolves.toMatchObject({ current: false })
    expect((await metersOf(former)).meters).toEqual([])
    const listed = (await former.get('/account/receipts')).body as { receipts: unknown[] }
    expect(listed.receipts.length).toBeGreaterThan(0)

    const successor = await owner('0123')
    await expect(accountOf(successor, '0123')).resolves.toMatchObject({ current: true })
    expect((await metersOf(successor)).meters.map((meter) => meter.serial).sort()).toEqual([
      'C-0005',
      'H-0005',
    ])
  })

  it('shows the meter that replaced another in its own values', async () => {
    await at('2026-12-22')
    const { meters, window } = await metersOf(await owner('0012'))
    expect(window).toMatchObject({ open: true, month: '2026-12' })
    const meter = meters.find((item) => item.serial === 'C-0012-R')
    const accepted = (await readingsOf('C-0012-R'))
      .filter((row) => row.status === 'accepted' && row.month === '2026-11')
      .sort((a, b) => a.version - b.version)
    expect(meter?.previous).toBe(accepted.at(-1)?.value)
    expect(meters.map((item) => item.serial)).not.toContain('C-0012')
  })

  it('is for owners only', async () => {
    const accountant = await api.signIn(SEED_ACCOUNTANT)
    for (const path of ['/account', '/account/meters', '/account/receipts', '/account/payments']) {
      await expect(accountant.get(path)).resolves.toMatchObject({ status: 403 })
      await expect(api.anonymous.get(path)).resolves.toMatchObject({ status: 401 })
    }
  })
})

describe('submitting readings', () => {
  it('refuses foreign, unknown and malformed meters without writing anything', async () => {
    await at('2026-12-22')
    const client = await owner('0002')
    const own = await nextValue(client, 'C-0002')
    const before = await database.db.select().from(schema.waterReadings)
    const send = (readings: unknown[]) => client.post('/account/readings', { readings })

    await expect(
      send([own, { meterId: SEED.meter('C-0003'), value: 999_999, idempotencyKey: randomUUID() }]),
    ).resolves.toMatchObject({ status: 403 })
    await expect(send([{ ...own, meterId: randomUUID() }])).resolves.toMatchObject({ status: 404 })
    await expect(send([{ ...own, meterId: 'x' }])).resolves.toMatchObject({ status: 400 })
    await expect(send([])).resolves.toMatchObject({ status: 400 })
    await expect(send([{ ...own, value: -1 }])).resolves.toMatchObject({ status: 400 })
    await expect(send([{ ...own, value: 0 }])).resolves.toMatchObject({ status: 422 })
    await expect(
      (await owner('0005')).post('/account/readings', {
        readings: [{ ...own, meterId: SEED.meter('C-0005'), idempotencyKey: randomUUID() }],
      }),
    ).resolves.toMatchObject({ status: 403 })

    expect(await database.db.select().from(schema.waterReadings)).toHaveLength(before.length)
  })

  it('writes one row for parallel identical submissions', async () => {
    await at('2026-12-22')
    const client = await owner('0003')
    const reading = await nextValue(client, 'C-0003')
    const before = (await readingsOf('C-0003')).length

    const answers = await Promise.all(
      Array.from({ length: 5 }, () =>
        client.post('/account/readings', { readings: [reading] }),
      ),
    )

    expect(answers.map((answer) => answer.status)).toEqual([201, 201, 201, 201, 201])
    expect(new Set(answers.map((answer) => JSON.stringify(answer.body))).size).toBe(1)
    expect(await readingsOf('C-0003')).toHaveLength(before + 1)
    const meter = (await metersOf(client)).meters.find((item) => item.serial === 'C-0003')
    expect(meter?.current).toEqual({ value: reading.value, status: 'accepted' })
  })

  it('answers a repeat after the window closed and after the owner changed', async () => {
    await at('2026-12-22')
    const client = await owner('0004')
    const reading = await nextValue(client, 'C-0004')
    const first = await client.post('/account/readings', { readings: [reading] })
    expect(first.status).toBe(201)
    const rows = (await readingsOf('C-0004')).length

    await at('2026-12-27')
    const late = await client.post('/account/readings', { readings: [reading] })
    expect(late).toMatchObject({ status: 201, body: first.body })
    await expect(
      client.post('/account/readings', {
        readings: [{ ...reading, idempotencyKey: randomUUID() }],
      }),
    ).resolves.toMatchObject({ status: 409 })
    await expect(
      client.post('/account/readings', { readings: [{ ...reading, value: reading.value + 1 }] }),
    ).resolves.toMatchObject({ status: 409 })

    await at('2026-12-24')
    await changeOwner(database.db, {
      apartmentId: SEED.apartment(4),
      ownerId: SEED.user('0001'),
      accountNumber: '0900',
      validFrom: '2026-12-23',
      reason: 'sold',
      userId: seedManager(1),
      now: kyivInstant('2026-12-24', 9),
      idempotencyKey: randomUUID(),
    })
    const sold = await client.post('/account/readings', { readings: [reading] })
    expect(sold).toMatchObject({ status: 201, body: first.body })
    await expect(
      client.post('/account/readings', {
        readings: [{ ...reading, idempotencyKey: randomUUID() }],
      }),
    ).resolves.toMatchObject({ status: 403 })
    expect(await readingsOf('C-0004')).toHaveLength(rows)
  })

  it('shows money given by hand and a changed fact as a stale draft', async () => {
    await at('2026-12-22')
    const client = await owner('0006')
    const now = kyivInstant('2026-12-22', 10)
    await calculatePeriod(database.db, '2026-12', now)
    const before = await accountOf(client, '0006')
    expect(before.draft?.stale).toBe(false)
    await importStatement(database.db, {
      text: statement(['21.12.2026', '5,00', 'TEST-ACCOUNT-6', 'за квартиру']),
      userId: SEED_ACCOUNTANT,
      now,
    })
    const payment = (await database.db.select().from(schema.payments)).find(
      (row) => row.bankReference === 'TEST-ACCOUNT-6',
    )
    await allocatePayment(database.db, {
      paymentId: payment?.id ?? '',
      parts: [{ accountId: SEED.account('0006'), amount: 500 }],
      userId: SEED_ACCOUNTANT,
      now,
      idempotencyKey: randomUUID(),
    })
    await calculatePeriod(database.db, '2026-12', now)
    await expect(accountOf(client, '0006')).resolves.toMatchObject({ draft: { stale: false } })
    await correctApartmentFacts(database.db, {
      apartmentId: SEED.apartment(6),
      validFrom: '2026-11-01',
      area: 6000,
      residents: 2,
      reason: 'measured',
      userId: seedManager(1),
      now,
      idempotencyKey: randomUUID(),
    })
    const after = await accountOf(client, '0006')
    expect(after.paidSince).toBe(before.paidSince + 500)
    expect(after.billed).toEqual(before.billed)
    expect(after.draft?.stale).toBe(true)
  })
})
