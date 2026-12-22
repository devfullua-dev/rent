/**
 * `pnpm bench`: median response time of the main reads, against a running compose stack.
 * It reports and does not judge: a limit would depend on the machine.
 */
import {
  accountListSchema,
  houseListSchema,
  periodListSchema,
  userListSchema,
  type Role,
} from '@kvartplata/contracts'
import { API_URL, WEB_URL } from '../e2e/settings.ts'

const WARM_UP = 3
const RUNS = 21

async function get(url: string, cookie: string): Promise<unknown> {
  const response = await fetch(url, { headers: { cookie }, redirect: 'manual' })
  const text = await response.text()
  if (response.status !== 200) {
    throw new Error(`${new URL(url).pathname}: status ${String(response.status)}`)
  }
  return response.headers.get('content-type')?.includes('json')
    ? (JSON.parse(text) as unknown)
    : text
}

async function signIn(role: Role): Promise<string> {
  const { users } = userListSchema.parse(await get(`${API_URL}/auth/users`, ''))
  const user = users.find((item) => item.role === role)
  if (!user) throw new Error(`the seed has no ${role}`)
  const response = await fetch(`${API_URL}/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId: user.id }),
  })
  const cookie = response.headers.get('set-cookie')?.split(';')[0]
  if (response.status !== 201 || cookie === undefined) {
    throw new Error(`sign-in failed: ${String(response.status)}`)
  }
  return cookie
}

async function median(url: string, cookie: string): Promise<number> {
  for (let run = 0; run < WARM_UP; run += 1) await get(url, cookie)
  const times: number[] = []
  for (let run = 0; run < RUNS; run += 1) {
    const started = performance.now()
    await get(url, cookie)
    times.push(performance.now() - started)
  }
  times.sort((a, b) => a - b)
  return times[Math.floor(RUNS / 2)] ?? 0
}

interface Target {
  name: string
  url: string
  cookie: string
}

async function targets(): Promise<Target[]> {
  const [owner, manager, accountant] = await Promise.all([
    signIn('owner'),
    signIn('manager'),
    signIn('accountant'),
  ])
  const { accounts } = accountListSchema.parse(await get(`${API_URL}/account`, owner))
  const { houses } = houseListSchema.parse(await get(`${API_URL}/houses`, manager))
  const { periods } = periodListSchema.parse(await get(`${API_URL}/periods`, accountant))
  const accountId = accounts[0]?.accountId
  const houseId = houses[0]?.id
  const closed = periods.findLast((period) => period.status === 'closed')?.month
  const open = periods.find((period) => period.status === 'open')?.month
  if (!accountId || !houseId || !closed || !open) throw new Error('the stack is not seeded')

  const api = (path: string, cookie: string, name = path): Target => ({
    name: `api ${name}`,
    url: `${API_URL}${path}`,
    cookie,
  })
  const web = (path: string, cookie: string, name = path): Target => ({
    name: `web ${name}`,
    url: `${WEB_URL}${path}`,
    cookie,
  })
  return [
    api('/account', owner),
    api('/account/meters', owner),
    api('/account/receipts', owner),
    api('/account/payments', owner),
    api(`/receipts/${accountId}/${closed}`, owner, '/receipts/{accountId}/{month}'),
    api(`/houses/${houseId}`, manager, '/houses/{houseId}'),
    api(`/houses/${houseId}/anomalies`, manager, '/houses/{houseId}/anomalies'),
    api(`/periods/${closed}`, accountant, '/periods/{closed month}'),
    api(`/periods/${open}`, accountant, '/periods/{open month}'),
    api('/payments/allocations', accountant),
    api('/notifications', owner),
    web('/account', owner),
    web(`/account/${closed}?account=${accountId}`, owner, '/account/{month}'),
    web(`/manager/${houseId}`, manager, '/manager/{house}'),
    web(`/accounting/${closed}`, accountant, '/accounting/{month}'),
    web('/accounting/statements', accountant),
    web('/notifications', owner),
  ]
}

const list = await targets()
process.stdout.write(`median of ${String(RUNS)} runs, milliseconds\n`)
// One at a time: parallel requests would measure each other.
for (const { name, url, cookie } of list) {
  const time = await median(url, cookie)
  process.stdout.write(`${time.toFixed(1).padStart(8)}  ${name}\n`)
}
