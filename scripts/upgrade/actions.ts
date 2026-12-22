/** What the people of the seed do, only through the HTTP API, on either version. */
import {
  accountListSchema,
  anomalyListSchema,
  houseListSchema,
  myMetersSchema,
  periodDetailsSchema,
  periodListSchema,
  unallocatedListSchema,
  userListSchema,
} from '@kvartplata/contracts'
import { randomUUID } from 'node:crypto'
import { eventually, expectStatus, read } from './http.ts'

export interface Sessions {
  accountant: string
  managers: { cookie: string; houseId: string; houseNumber: number }[]
  /** By account number. */
  owners: Map<string, { cookie: string; accountId: string }>
}

/** Account 0002 gets a heat meter, 0055 is under 30 m², 0003 is a debtor. */
export const METERED = '0002'
export const SMALL = '0055'
export const DEBTOR = '0003'

export async function signInAll(): Promise<Sessions> {
  const { users } = await read(userListSchema, '/auth/users', '')
  const signIn = async (userId: string): Promise<string> =>
    (await expectStatus(201, '/auth/session', { method: 'POST', body: { userId } })).cookie
  const accountant = users.find((user) => user.role === 'accountant')
  if (!accountant) throw new Error('the seed has no accountant')
  const sessions: Sessions = {
    accountant: await signIn(accountant.id),
    managers: [],
    owners: new Map(),
  }
  for (const user of users) {
    if (user.role === 'accountant') continue
    const cookie = await signIn(user.id)
    if (user.role === 'manager') {
      const [house] = (await read(houseListSchema, '/houses', cookie)).houses
      if (!house) throw new Error('a manager without a house')
      sessions.managers.push({ cookie, houseId: house.id, houseNumber: house.number })
      continue
    }
    for (const account of (await read(accountListSchema, '/account', cookie)).accounts) {
      if ([METERED, SMALL, DEBTOR].includes(account.number)) {
        sessions.owners.set(account.number, { cookie, accountId: account.accountId })
      }
    }
  }
  sessions.managers.sort((a, b) => a.houseNumber - b.houseNumber)
  return sessions
}

export function ownerOf(sessions: Sessions, account: string): { cookie: string; accountId: string } {
  const owner = sessions.owners.get(account)
  if (!owner) throw new Error(`no owner of account ${account}`)
  return owner
}

/** The anomaly and the unrecognised payments that the seed leaves in December 2026. */
export async function resolveSeedQueues(sessions: Sessions): Promise<void> {
  for (const { cookie, houseId } of sessions.managers) {
    const path = `/houses/${houseId}/anomalies`
    for (const { readingId } of (await read(anomalyListSchema, path, cookie)).anomalies) {
      await expectStatus(204, `/readings/${readingId}/decision`, {
        method: 'POST',
        cookie,
        body: { decision: 'rejected' },
      })
    }
  }
  const { accountant } = sessions
  const queue = await read(unallocatedListSchema, '/payments/unallocated', accountant)
  for (const payment of queue.payments) {
    const number = payment.bankReference.slice(-4)
    const account = queue.accounts.find((item) => item.number === number)
    if (!account) throw new Error(`no account for the payment ${payment.bankReference}`)
    await expectStatus(204, `/payments/${payment.id}/allocations`, {
      method: 'POST',
      cookie: accountant,
      body: {
        parts: [{ accountId: account.id, amount: payment.rest }],
        idempotencyKey: randomUUID(),
      },
    })
  }
}

export async function saveHeat(
  sessions: Sessions,
  month: string,
  consumption: number,
): Promise<void> {
  for (const { cookie, houseId } of sessions.managers) {
    const body = { month, consumption }
    await expectStatus(204, `/houses/${houseId}/heat`, { method: 'PUT', cookie, body })
  }
}

/** Submits every meter of the owner that the filter takes, `step` above what it showed. */
export async function submitReadings(
  cookie: string,
  step: number,
  service: (name: string) => boolean,
): Promise<void> {
  const { meters } = await read(myMetersSchema, '/account/meters', cookie)
  const readings = meters
    .filter((meter) => service(meter.service))
    .map((meter) => ({
      meterId: meter.meterId,
      value: meter.previous + step,
      idempotencyKey: randomUUID(),
    }))
  if (readings.length === 0) throw new Error('no meter to submit')
  await expectStatus(201, '/account/readings', { method: 'POST', cookie, body: { readings } })
}

export const periodOf = (sessions: Sessions, month: string) =>
  read(periodDetailsSchema, `/periods/${month}`, sessions.accountant)

export async function exists(sessions: Sessions, month: string): Promise<void> {
  // Reading the heat of a house is what makes the API open the months that have come.
  const [manager] = sessions.managers
  if (!manager) throw new Error('no manager')
  await expectStatus(200, `/houses/${manager.houseId}/heat`, { cookie: manager.cookie })
  const { periods } = await read(periodListSchema, '/periods', sessions.accountant)
  if (!periods.some((period) => period.month === month)) throw new Error(`no period ${month}`)
}

export async function requestCalculation(sessions: Sessions, month: string): Promise<void> {
  const options = { method: 'POST', cookie: sessions.accountant } as const
  await expectStatus(202, `/periods/${month}/calculation`, options)
}

export async function calculate(sessions: Sessions, month: string): Promise<void> {
  const before = (await periodOf(sessions, month)).period.draft?.calculatedAt
  await requestCalculation(sessions, month)
  await eventually(`the calculation of ${month}`, async () => {
    const { draft } = (await periodOf(sessions, month)).period
    return draft !== null && !draft.stale && draft.calculatedAt !== before
  })
}

export async function close(sessions: Sessions, month: string): Promise<void> {
  const options = { method: 'POST', cookie: sessions.accountant } as const
  await expectStatus(200, `/periods/${month}/closing`, options)
}
