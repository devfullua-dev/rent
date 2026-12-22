import { randomUUID } from 'node:crypto'
import { SEED_ACCOUNTANT } from '@kvartplata/db'
import { cloneDatabase, type TestDatabase } from '@kvartplata/db/testing'
import { kyivInstant } from '@kvartplata/domain'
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

interface Queue {
  payments: { id: string; rest: number }[]
  accounts: { id: string; number: string }[]
}
interface Allocation {
  id: string
  paymentId: string
  accountNumber: string
  amount: number
  reversesId: string | null
  reversed: boolean
  reason: string | null
}

const queue = async (): Promise<Queue> =>
  (await accountant.get('/payments/unallocated')).body as Queue
const journalOf = async (paymentId: string): Promise<Allocation[]> =>
  (
    (await accountant.get('/payments/allocations')).body as { allocations: Allocation[] }
  ).allocations.filter((row) => row.paymentId === paymentId)
const firstWaiting = async () => {
  const [payment] = (await queue()).payments
  if (!payment) throw new Error('the seed leaves payments to a person')
  return payment
}
const allocate = (paymentId: string, parts: object[], idempotencyKey: string) =>
  accountant.post(`/payments/${paymentId}/allocations`, { parts, idempotencyKey })

describe('payments', () => {
  it('offers the unrecognised payments and every account, former owners included', async () => {
    const { payments, accounts } = await queue()
    expect(payments.length).toBeGreaterThan(0)
    expect(accounts).toHaveLength(83)
    expect(accounts[0]).toMatchObject({ number: '0001', apartment: 1 })
  })

  it('splits a payment once for one key, even when sent twice at once', async () => {
    const payment = await firstWaiting()
    const half = Math.floor(payment.rest / 2)
    const parts = [
      { accountId: SEED.account('0001'), amount: half },
      { accountId: SEED.account('0002'), amount: payment.rest - half },
    ]
    const key = randomUUID()
    const answers = await Promise.all([
      allocate(payment.id, parts, key),
      allocate(payment.id, parts, key),
    ])
    expect(answers.map((answer) => answer.status)).toEqual([204, 204])
    // A retry written in capitals is the same request.
    const shouted = parts.map((part) => ({ ...part, accountId: part.accountId.toUpperCase() }))
    await expect(
      allocate(payment.id.toUpperCase(), shouted, key.toUpperCase()),
    ).resolves.toMatchObject({ status: 204 })
    expect(await journalOf(payment.id)).toHaveLength(2)
    expect((await queue()).payments.map((row) => row.id)).not.toContain(payment.id)
    await expect(allocate(payment.id, [parts[0] ?? {}], key)).resolves.toMatchObject({
      status: 409,
    })
  })

  it('reverses an allocation once and returns the money to the queue', async () => {
    const payment = await firstWaiting()
    const parts = [{ accountId: SEED.account('0003').toUpperCase(), amount: payment.rest }]
    await expect(allocate(payment.id, parts, randomUUID())).resolves.toMatchObject({ status: 204 })
    const [made] = await journalOf(payment.id)
    const reverse = (reason: string) =>
      accountant.post(`/allocations/${made?.id ?? ''}/reversal`, { reason })
    await expect(reverse('  ')).resolves.toMatchObject({ status: 400 })
    const answers = await Promise.all([reverse('wrong flat'), reverse('wrong flat')])
    expect(answers.map((answer) => answer.status)).toEqual([204, 204])
    await expect(reverse('again')).resolves.toMatchObject({ status: 204 })
    const journal = await journalOf(payment.id)
    expect(journal).toHaveLength(2)
    const reversal = journal.find((row) => row.reversesId !== null)
    expect(reversal).toMatchObject({
      reversesId: made?.id,
      amount: -payment.rest,
      reason: 'wrong flat',
      accountNumber: '0003',
      reversed: false,
    })
    expect(journal.find((row) => row.id === made?.id)?.reversed).toBe(true)
    expect((await queue()).payments).toContainEqual(expect.objectContaining(payment))
    await expect(
      accountant.post(`/allocations/${reversal?.id ?? ''}/reversal`, { reason: 'x' }),
    ).resolves.toMatchObject({ status: 409 })
  })

  it('refuses a wrong sum, an unknown payment or account and a broken form', async () => {
    const payment = await firstWaiting()
    const part = { accountId: SEED.account('0001'), amount: payment.rest }
    await expect(
      allocate(payment.id, [{ ...part, amount: payment.rest + 1 }], randomUUID()),
    ).resolves.toMatchObject({ status: 409 })
    await expect(allocate(randomUUID(), [part], randomUUID())).resolves.toMatchObject({
      status: 404,
    })
    await expect(
      allocate(payment.id, [{ ...part, accountId: randomUUID() }], randomUUID()),
    ).resolves.toMatchObject({ status: 404 })
    await expect(allocate(payment.id, [part, part], randomUUID())).resolves.toMatchObject({
      status: 400,
    })
    await expect(allocate(payment.id, [], randomUUID())).resolves.toMatchObject({ status: 400 })
    await expect(
      accountant.post(`/allocations/${randomUUID()}/reversal`, { reason: 'x' }),
    ).resolves.toMatchObject({ status: 404 })
    expect((await queue()).payments).toContainEqual(expect.objectContaining(payment))
  })

  it('lets nobody but the accountant in', async () => {
    const owner = await api.signIn(SEED.user('0001'))
    const payment = await firstWaiting()
    await expect(owner.get('/payments/unallocated')).resolves.toMatchObject({ status: 403 })
    await expect(owner.get('/payments/allocations')).resolves.toMatchObject({ status: 403 })
    await expect(
      owner.post(`/payments/${payment.id}/allocations`, {
        parts: [{ accountId: SEED.account('0001'), amount: payment.rest }],
        idempotencyKey: randomUUID(),
      }),
    ).resolves.toMatchObject({ status: 403 })
    await expect(
      owner.post(`/allocations/${randomUUID()}/reversal`, { reason: 'x' }),
    ).resolves.toMatchObject({ status: 403 })
    expect((await queue()).payments).toContainEqual(expect.objectContaining(payment))
  })
})
