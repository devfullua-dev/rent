/** A year of work on the old version, up to an open October 2027 with a draft by the old rules. */
import { myReceiptListSchema, receiptSchema } from '@kvartplata/contracts'
import {
  calculate,
  close,
  DEBTOR,
  exists,
  METERED,
  ownerOf,
  resolveSeedQueues,
  saveHeat,
  SMALL,
  submitReadings,
  type Sessions,
} from './actions.ts'
import { expectStatus, read, setClock } from './http.ts'

/** Thousandths of Gcal per house and heating month, the same on both versions. */
export const HEAT = 40_000
export const OPEN = '2027-10'

const CLOSED = [
  '2026-12',
  '2027-01',
  '2027-02',
  '2027-03',
  '2027-04',
  '2027-05',
  '2027-06',
  '2027-07',
  '2027-08',
  '2027-09',
]

export async function makeOldData(sessions: Sessions): Promise<void> {
  await resolveSeedQueues(sessions)
  for (const [index, month] of CLOSED.entries()) {
    const next = CLOSED[index + 1] ?? OPEN
    await setClock(`${next}-02T10:00:00Z`)
    await exists(sessions, next)
    // December's heat is in the seed; the season ends on 10 April.
    if (month >= '2027-01' && month <= '2027-04') await saveHeat(sessions, month, HEAT)
    await calculate(sessions, month)
    await close(sessions, month)
  }
  await setClock(`${OPEN}-22T10:00:00Z`)
  // October heats by the new rules: without the house meter no version could calculate it.
  await saveHeat(sessions, OPEN, HEAT)
  for (const account of [METERED, SMALL]) {
    await submitReadings(ownerOf(sessions, account).cookie, 3000, () => true)
  }
  await calculate(sessions, OPEN)
}

export interface Frozen {
  path: string
  cookie: string
  text: string
}

/** The raw answers about closed months: whole periods, and receipts as their owners see them. */
export async function freezeClosed(sessions: Sessions): Promise<Frozen[]> {
  const asked = CLOSED.map((month) => ({
    path: `/periods/${month}`,
    cookie: sessions.accountant,
  }))
  for (const account of [METERED, SMALL, DEBTOR]) {
    const { cookie, accountId } = ownerOf(sessions, account)
    const { receipts } = await read(myReceiptListSchema, '/account/receipts', cookie)
    for (const receipt of receipts) {
      if (receipt.accountId !== accountId) continue
      asked.push({ path: `/receipts/${accountId}/${receipt.month}`, cookie })
    }
  }
  const frozen: Frozen[] = []
  for (const { path, cookie } of asked) {
    frozen.push({ path, cookie, text: (await expectStatus(200, path, { cookie })).text })
  }
  return frozen
}

export async function expectFrozen(frozen: Frozen[], port?: number): Promise<void> {
  for (const { path, cookie, text } of frozen) {
    const options = port === undefined ? { cookie } : { cookie, port }
    const now = (await expectStatus(200, path, options)).text
    if (now !== text) throw new Error(`a closed answer changed: ${path} ${String(port ?? '')}`)
  }
}

export async function receiptOf(sessions: Sessions, account: string, month: string) {
  // A preliminary receipt of an open month is shown to the accountant alone.
  const { accountId } = ownerOf(sessions, account)
  return read(receiptSchema, `/receipts/${accountId}/${month}`, sessions.accountant)
}
