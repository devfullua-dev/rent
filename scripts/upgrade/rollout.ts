/** Migrations first, then one copy at a time under traffic; the single web copy last. */
import { houseDetailsSchema } from '@kvartplata/contracts'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  METERED,
  ownerOf,
  periodOf,
  requestCalculation,
  submitReadings,
  type Sessions,
} from './actions.ts'
import { call, eventually, expectStatus, WEB } from './http.ts'
import { OPEN } from './old-data.ts'
import type { Stack } from './stack.ts'
import { managerPages, type Traffic } from './traffic.ts'

async function replace(stack: Stack, traffic: Traffic, service: string): Promise<void> {
  console.log(`replacing ${service}`)
  traffic.replacing.add(service)
  await stack.compose('new', 'up', '-d', '--no-deps', '--wait', service)
  if (service.startsWith('api-')) await routed(stack, service)
  traffic.replacing.delete(service)
}

/** Until the balancer, which caches addresses, has sent a request to the new container. */
async function routed(stack: Stack, service: string): Promise<void> {
  const upstream = `"upstream":"${await stack.address(service)}:3001"`
  const ids: string[] = []
  await eventually(`the balancer to reach ${service}`, async () => {
    const id = `upgrade-${randomUUID()}`
    ids.push(id)
    await expectStatus(200, '/health', { headers: { 'x-request-id': id } })
    const log = await stack.compose('new', 'logs', '--no-log-prefix', 'balancer')
    return log
      .split('\n')
      .some((line) => line.includes(upstream) && ids.some((sent) => line.includes(sent)))
  })
}

/** The single meter is installed while one API copy is old and one new. */
async function installMeter(sessions: Sessions, port: number): Promise<void> {
  const [manager] = sessions.managers
  if (!manager) throw new Error('no manager')
  const { text } = await expectStatus(200, `/houses/${manager.houseId}`, {
    cookie: manager.cookie,
  })
  // Account numbers follow the flats of the seed: 0002 is flat 2 of house 1.
  const flat = houseDetailsSchema
    .parse(JSON.parse(text))
    .apartments.find((item) => item.accounts.some((account) => account.number === METERED))
  if (!flat) throw new Error('the metered flat is not in house 1')
  await expectStatus(201, `/apartments/${flat.id}/heat-meter`, {
    method: 'POST',
    port,
    cookie: manager.cookie,
    body: { serial: 'UPGRADE-HEAT-1', initialValue: 1000 },
  })
  // The meter is billed from November; a reading now keeps October's part out of November's.
  const { cookie } = ownerOf(sessions, METERED)
  await submitReadings(cookie, 500, (service) => service === 'heat')
}

export async function rollOut(
  stack: Stack,
  sessions: Sessions,
  traffic: Traffic,
  apiPort: number,
): Promise<void> {
  const drafted = (await periodOf(sessions, OPEN)).period.draft?.calculatedAt
  console.log('migrating')
  await stack.compose('new', 'run', '--rm', '--no-deps', 'setup')

  // Both workers are old: they must leave the month, not calculate it by the old rules.
  await requestCalculation(sessions, OPEN)
  await sleep(8000)
  const waiting = await periodOf(sessions, OPEN)
  if (waiting.period.draft?.calculatedAt !== drafted) {
    throw new Error('an old worker calculated a month of the new rules')
  }
  if (!waiting.blockers.some((b) => b === 'engine-outdated' || b === 'draft-outdated')) {
    throw new Error(`the old draft could be closed: ${waiting.blockers.join(', ')}`)
  }

  await replace(stack, traffic, 'api-1')
  await installMeter(sessions, apiPort)
  await replace(stack, traffic, 'worker-1')
  await requestCalculation(sessions, OPEN)
  await eventually('a calculation with one new worker', async () => {
    const { draft } = (await periodOf(sessions, OPEN)).period
    return draft !== null && !draft.stale && draft.calculatedAt !== drafted
  })
  await replace(stack, traffic, 'api-2')
  await replace(stack, traffic, 'worker-2')
}

export async function replaceWeb(stack: Stack, sessions: Sessions, owner: string): Promise<void> {
  console.log('replacing web')
  await stack.compose('new', 'up', '-d', '--no-deps', '--wait', 'web')
  await eventually('the site', async () => (await call('/login', { port: WEB })).status === 200)
  const pages = [
    { path: '/account', cookie: owner },
    { path: `/accounting/${OPEN}`, cookie: sessions.accountant },
    ...(await managerPages(sessions)),
  ]
  for (const { path, cookie } of pages) await expectStatus(200, path, { port: WEB, cookie })
}
