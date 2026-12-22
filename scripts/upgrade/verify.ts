/** October closes and November is drafted on the new version; the stage-two rules show in both. */
import {
  calculate,
  close,
  DEBTOR,
  exists,
  METERED,
  ownerOf,
  periodOf,
  saveHeat,
  SMALL,
  submitReadings,
  type Sessions,
} from './actions.ts'
import { setClock } from './http.ts'
import { HEAT, OPEN, receiptOf } from './old-data.ts'

/** Kopiykas of the seed's tariffs. */
const MAINTENANCE_PER_M2 = 920
const HEAT_PER_GCAL = 165_493
/** Thousandths of Gcal the flat's own meter counts in November. */
const METERED_HEAT = 1500

type Receipt = Awaited<ReturnType<typeof receiptOf>>

const chargeOf = (receipt: Receipt, service: string): number =>
  receipt.lines
    .filter((line) => line.type === 'charge' && line.service === service)
    .reduce((sum, line) => sum + line.amount, 0)

function equal(what: string, actual: number, expected: number): void {
  if (actual !== expected) {
    throw new Error(`${what}: ${String(actual)} instead of ${String(expected)}`)
  }
}

/** Unpaid principal of the debtor before October, split into September and everything older. */
async function debtBeforeOctober(sessions: Sessions) {
  const periods = await periodOf(sessions, '2027-09')
  const { accountId } = ownerOf(sessions, DEBTOR)
  if (!periods.receipts.some((item) => item.accountId === accountId)) {
    throw new Error('the debtor has no receipt of September')
  }
  let unpaid = 0
  let september = 0
  let month = '2025-12'
  while (month <= '2027-09') {
    const receipt = await receiptOf(sessions, DEBTOR, month)
    const principal = receipt.lines
      .filter((line) => line.type !== 'penalty' && line.subject !== 'penalty')
      .reduce((sum, line) => sum + line.amount, 0)
    unpaid += principal - receipt.payments
    if (month === '2027-09') september = principal
    const [year, number] = month.split('-').map(Number) as [number, number]
    month =
      number === 12
        ? `${String(year + 1)}-01`
        : `${String(year)}-${String(number + 1).padStart(2, '0')}`
  }
  return { older: unpaid - september, september }
}

export async function verifyNewRules(sessions: Sessions, oldSmall: Receipt): Promise<void> {
  const debt = await debtBeforeOctober(sessions)

  await setClock('2027-11-02T10:00:00Z')
  await exists(sessions, '2027-11')
  await saveHeat(sessions, OPEN, HEAT)
  await calculate(sessions, OPEN)
  const october = await receiptOf(sessions, SMALL, OPEN)
  const minimal = MAINTENANCE_PER_M2 * 30
  equal('maintenance of a flat under 30 m²', chargeOf(october, 'maintenance'), minimal)
  if (chargeOf(oldSmall, 'maintenance') >= minimal) {
    throw new Error('the old draft already had the minimum: the data proves nothing')
  }
  await close(sessions, OPEN)

  await setClock('2027-11-22T10:00:00Z')
  const metered = ownerOf(sessions, METERED).cookie
  await submitReadings(metered, METERED_HEAT, (service) => service === 'heat')
  await setClock('2027-12-02T10:00:00Z')
  await exists(sessions, '2027-12')
  await saveHeat(sessions, '2027-11', HEAT)
  await calculate(sessions, '2027-11')

  const own = await receiptOf(sessions, METERED, '2027-11')
  const byMeter = Math.round((METERED_HEAT * HEAT_PER_GCAL) / 1000)
  equal('heat of the metered flat', chargeOf(own, 'heat'), byMeter)
  const { receipts } = await periodOf(sessions, '2027-11')
  const house = receipts.filter((receipt) => receipt.address === own.address)
  const billed = house.reduce((sum, receipt) => sum + chargeOf(receipt, 'heat'), 0)
  equal('heat of the house', billed, Math.round((HEAT * HEAT_PER_GCAL) / 1000))

  // October's days at 0.1 %: all older debt for 31 days, September's from the 21st for 11.
  const late = await receiptOf(sessions, DEBTOR, '2027-11')
  const penalty = late.lines.find((line) => line.type === 'penalty' && line.month === OPEN)
  const expected = Math.round(((debt.older * 31 + debt.september * 11) * 1000) / 1_000_000)
  equal('penalty for October', penalty?.amount ?? 0, expected)
}
