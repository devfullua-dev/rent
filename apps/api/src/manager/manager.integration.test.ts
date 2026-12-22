import { SEED, setTime, startApi, type Client, type TestApi } from '@kvartplata/api/testing'
import { schema, SEED_ACCOUNTANT, seedManager } from '@kvartplata/db'
import { cloneDatabase, type TestDatabase } from '@kvartplata/db/testing'
import { kyivInstant } from '@kvartplata/domain'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest'

let api: TestApi
let database: TestDatabase
let manager: Client
let stranger: Client

const HOUSE = SEED.house(1)

beforeAll(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'seeded')
  api = await startApi({ DATABASE_URL: database.url, REDIS_URL: `${inject('redisUrl')}/1` })
  manager = await api.signIn(seedManager(1))
  stranger = await api.signIn(seedManager(2))
})
beforeEach(async () => {
  await setTime(database, kyivInstant('2026-12-22', 12))
})
afterAll(async () => {
  await api.close()
  await database.close()
})

const why = () => ({ reason: 'checked on site', idempotencyKey: randomUUID() })

async function snapshot() {
  const { db } = database
  return JSON.stringify(
    await Promise.all(
      [
        schema.periods,
        schema.corrections,
        schema.accounts,
        schema.apartmentFacts,
        schema.waterMeters,
        schema.waterReadings,
        schema.heatReadings,
      ].map(async (table) => (await db.select().from(table)).map((row) => JSON.stringify(row)).sort()),
    ),
  )
}

/** A reading far above the usual, waiting for a decision. */
async function anomaly(account: string, serial: string) {
  const owner = await api.signIn(SEED.user(account))
  const { meters } = (await owner.get('/account/meters')).body as {
    meters: { serial: string; previous: number }[]
  }
  const previous = meters.find((meter) => meter.serial === serial)?.previous ?? 0
  const answer = await owner.post('/account/readings', {
    readings: [
      { meterId: SEED.meter(serial), value: previous + 90_000, idempotencyKey: randomUUID() },
    ],
  })
  const [reading] = (answer.body as { readings: { id: string; status: string }[] }).readings
  expect(reading?.status).toBe('pending')
  return { id: reading?.id ?? '', previous, value: previous + 90_000 }
}

/** Parallel identical requests must answer alike. */
async function together(send: () => ReturnType<Client['post']>) {
  const answers = await Promise.all(Array.from({ length: 4 }, send))
  expect(answers.map((answer) => answer.status)).toEqual([201, 201, 201, 201])
  expect(new Set(answers.map((answer) => JSON.stringify(answer.body))).size).toBe(1)
  return (answers[0]?.body as { id: string }).id
}

const correctionRows = async (id: string) =>
  (await database.db.select().from(schema.corrections)).filter((row) => row.id === id)

describe('access to a house', () => {
  it('lists only the own house', async () => {
    const answer = await manager.get('/houses')
    expect(answer.body).toEqual({
      houses: [{ id: HOUSE, number: 1, address: 'Київ, вул. Садова, 12' }],
    })
    const owner = await api.signIn(SEED.user('0001'))
    await expect(owner.get('/houses')).resolves.toMatchObject({ status: 403 })
    await expect(api.anonymous.get('/houses')).resolves.toMatchObject({ status: 401 })
  })

  it('refuses the manager of another house everywhere and changes nothing', async () => {
    const pending = await anomaly('0002', 'C-0002')
    const before = await snapshot()
    const account = SEED.account('0123')
    const calls: [string, string, unknown?][] = [
      ['GET', `/houses/${HOUSE}`],
      ['GET', `/houses/${HOUSE}/anomalies`],
      ['GET', `/houses/${HOUSE}/heat`],
      ['GET', `/houses/${HOUSE}/corrections`],
      ['PUT', `/houses/${HOUSE}/heat`, { month: '2026-12', consumption: 1 }],
      ['POST', `/readings/${pending.id}/decision`, { decision: 'accepted' }],
      [
        'POST',
        `/meters/${SEED.meter('C-0003')}/replacement`,
        { finalValue: 999_999, serial: 'X-1', initialValue: 0 },
      ],
      [
        'POST',
        '/corrections/reading',
        { meterId: SEED.meter('C-0003'), month: '2026-11', value: 1, ...why() },
      ],
      [
        'POST',
        '/corrections/facts',
        {
          apartmentId: SEED.apartment(3),
          validFrom: '2026-11-01',
          area: 1,
          residents: 1,
          ...why(),
        },
      ],
      [
        'POST',
        '/corrections/owner',
        {
          apartmentId: SEED.apartment(3),
          ownerId: SEED.user('0001'),
          accountNumber: '0901',
          validFrom: '2026-12-01',
          ...why(),
        },
      ],
      ['POST', '/corrections/owner-date', { accountId: account, validFrom: '2026-03-18', ...why() }],
      ['POST', '/corrections/heat', { houseId: HOUSE, month: '2026-11', consumption: 1, ...why() }],
    ]
    for (const [method, path, body] of calls) {
      const answer = await stranger.call(method, path, body)
      expect([path, answer.status]).toEqual([path, 403])
    }
    expect(await snapshot()).toBe(before)
  })

  it('answers 404 for unknown and 400 for malformed ids', async () => {
    const unknown = randomUUID()
    await expect(manager.get(`/houses/${unknown}`)).resolves.toMatchObject({ status: 404 })
    await expect(manager.get('/houses/x')).resolves.toMatchObject({ status: 400 })
    await expect(
      manager.post(`/readings/${unknown}/decision`, { decision: 'accepted' }),
    ).resolves.toMatchObject({ status: 404 })
    await expect(
      manager.post('/readings/x/decision', { decision: 'accepted' }),
    ).resolves.toMatchObject({ status: 400 })
    await expect(
      manager.post(`/meters/${unknown}/replacement`, {
        finalValue: 1,
        serial: 'X-2',
        initialValue: 0,
      }),
    ).resolves.toMatchObject({ status: 404 })
    await expect(
      manager.post('/corrections/owner-date', {
        accountId: unknown,
        validFrom: '2026-03-18',
        ...why(),
      }),
    ).resolves.toMatchObject({ status: 404 })
  })
})

describe('house pages', () => {
  it('shows apartments, owners and meters', async () => {
    const body = (await manager.get(`/houses/${HOUSE}`)).body as {
      apartments: { number: number; accounts: { number: string }[]; meters: unknown[] }[]
      owners: unknown[]
    }
    expect(body.apartments).toHaveLength(40)
    expect(body.apartments[4]?.accounts.map((item) => item.number)).toEqual(['0005', '0123'])
    expect(body.apartments[11]?.meters).toHaveLength(3)
    expect(body.owners).toHaveLength(83)
  })

  it('lists an anomaly and applies the decision once', async () => {
    const pending = await anomaly('0008', 'C-0008')
    const listed = async () =>
      (
        (await manager.get(`/houses/${HOUSE}/anomalies`)).body as {
          anomalies: { readingId: string; previous: number; value: number; apartment: number }[]
        }
      ).anomalies.find((item) => item.readingId === pending.id)
    await expect(listed()).resolves.toMatchObject({
      apartment: 8,
      previous: pending.previous,
      value: pending.value,
    })
    const decide = (decision: string) =>
      manager.post(`/readings/${pending.id}/decision`, { decision })
    await expect(decide('rejected')).resolves.toMatchObject({ status: 204 })
    await expect(decide('rejected')).resolves.toMatchObject({ status: 204 })
    await expect(decide('accepted')).resolves.toMatchObject({ status: 409 })
    await expect(listed()).resolves.toBeUndefined()
  })

  it('replaces a meter once', async () => {
    const meterId = SEED.meter('C-0009')
    const body = { finalValue: 999_999, serial: 'C-0009-R', initialValue: 5 }
    const id = await together(() => manager.post(`/meters/${meterId}/replacement`, body))
    const meters = await database.db.select().from(schema.waterMeters)
    expect(meters.filter((meter) => meter.serial === 'C-0009-R').map((meter) => meter.id)).toEqual([
      id,
    ])
    await expect(
      manager.post(`/meters/${meterId}/replacement`, { ...body, serial: 'C-0009-S' }),
    ).resolves.toMatchObject({ status: 409 })
    await expect(
      manager.post(`/meters/${SEED.meter('C-0010')}/replacement`, {
        ...body,
        finalValue: 0,
        serial: 'C-0010-R',
      }),
    ).resolves.toMatchObject({ status: 400 })
  })

  it('saves the heat of an open month only', async () => {
    const save = (month: string, consumption: number) =>
      manager.call('PUT', `/houses/${HOUSE}/heat`, { month, consumption })
    await expect(save('2026-12', 12_345)).resolves.toMatchObject({ status: 204 })
    await expect(save('2026-12', 12_345)).resolves.toMatchObject({ status: 204 })
    await expect(save('2026-11', 1)).resolves.toMatchObject({ status: 409 })
    await expect(save('2031-01', 1)).resolves.toMatchObject({ status: 404 })
    await expect(save('2026-12', -1)).resolves.toMatchObject({ status: 400 })
    const { readings } = (await manager.get(`/houses/${HOUSE}/heat`)).body as {
      readings: { month: string; consumption: number | null; closed: boolean }[]
    }
    expect(readings[0]).toEqual({ month: '2026-12', consumption: 12_345, closed: false })
    expect(readings).toHaveLength(13)
    expect(readings.at(-1)).toMatchObject({ month: '2025-12', closed: true })
  })
})

describe('corrections', () => {
  it('writes each one once and lists it', async () => {
    const reading = { meterId: SEED.meter('C-0013'), month: '2026-12', value: 500_000, ...why() }
    const readingId = await together(() => manager.post('/corrections/reading', reading))
    const facts = {
      apartmentId: SEED.apartment(13),
      validFrom: '2026-11-01',
      area: 5500,
      residents: 3,
      ...why(),
    }
    const factsId = await together(() => manager.post('/corrections/facts', facts))
    const owner = {
      apartmentId: SEED.apartment(14),
      ownerId: SEED.user('0001'),
      accountNumber: '0902',
      validFrom: '2026-12-01',
      ...why(),
    }
    const ownerId = await together(() => manager.post('/corrections/owner', owner))
    const date = { accountId: SEED.account('0902'), validFrom: '2026-12-02', ...why() }
    const dateId = await together(() => manager.post('/corrections/owner-date', date))
    const heat = { houseId: HOUSE, month: '2026-11', consumption: 20_000, ...why() }
    const heatId = await together(() => manager.post('/corrections/heat', heat))

    const ids = [readingId, factsId, ownerId, dateId, heatId]
    for (const id of ids) expect(await correctionRows(id)).toHaveLength(1)
    const { corrections } = (await manager.get(`/houses/${HOUSE}/corrections`)).body as {
      corrections: { id: string; apartment: number | null; appliedMonth: string | null }[]
    }
    expect(corrections.map((row) => row.id)).toEqual(expect.arrayContaining(ids))
    expect(corrections.find((row) => row.id === heatId)).toMatchObject({
      apartment: null,
      appliedMonth: null,
    })
    expect(corrections.some((row) => row.appliedMonth !== null)).toBe(true)

    await expect(
      manager.post('/corrections/facts', { ...facts, area: 1 }),
    ).resolves.toMatchObject({ status: 409 })
  })

  it('refuses a wrong value, month or owner and writes nothing', async () => {
    const before = await snapshot()
    const meterId = SEED.meter('C-0015')
    const reading = (month: string, value: number) =>
      manager.post('/corrections/reading', { meterId, month, value, ...why() })
    const owner = (ownerId: string, accountNumber: string) =>
      manager.post('/corrections/owner', {
        apartmentId: SEED.apartment(15),
        ownerId,
        accountNumber,
        validFrom: '2026-12-01',
        ...why(),
      })
    await expect(reading('2027-01', 900_000)).resolves.toMatchObject({ status: 400 })
    await expect(reading('2026-11', 0)).resolves.toMatchObject({ status: 422 })
    await expect(owner(randomUUID(), '0903')).resolves.toMatchObject({ status: 404 })
    await expect(owner(SEED_ACCOUNTANT, '0903')).resolves.toMatchObject({ status: 400 })
    await expect(owner(SEED.user('0001'), '0001')).resolves.toMatchObject({ status: 409 })
    await expect(
      manager.post('/corrections/facts', {
        apartmentId: SEED.apartment(15),
        validFrom: '2026-02-30',
        area: 100,
        residents: 1,
        ...why(),
      }),
    ).resolves.toMatchObject({ status: 400 })
    expect(await snapshot()).toBe(before)
  })
})

describe('installing a heat meter', () => {
  const path = `/apartments/${SEED.apartment(3)}/heat-meter`
  const meter = { serial: 'HEAT-3', initialValue: 0 }

  it('is for the manager of the house, and a parallel repeat installs one', async () => {
    await expect(stranger.post(path, meter)).resolves.toMatchObject({ status: 403 })
    const owner = await api.signIn(SEED.user('0001'))
    await expect(owner.post(path, meter)).resolves.toMatchObject({ status: 403 })
    const [first, second] = await Promise.all([
      manager.post(path, meter),
      manager.post(path, meter),
    ])
    expect([first.status, second.status]).toEqual([201, 201])
    expect(second.body).toEqual(first.body)
    const other = { serial: 'HEAT-3B', initialValue: 0 }
    await expect(manager.post(path, other)).resolves.toMatchObject({ status: 409 })
  })
})
