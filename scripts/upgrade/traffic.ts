/** Reads and writes that go on while the copies are replaced; every wrong answer is kept. */
import { setTimeout as sleep } from 'node:timers/promises'
import { METERED, ownerOf, type Sessions } from './actions.ts'
import { BALANCER, call, COPIES, WEB, type Call } from './http.ts'
import type { Frozen } from './old-data.ts'

export interface Traffic {
  /** Copies being recreated: a connection sent to one of them directly may fail. */
  replacing: Set<string>
  stop(): Promise<{ sent: number; problems: string[] }>
}

interface Probe {
  path: string
  options: Call
  status: number
  text?: string
}

export async function startTraffic(
  sessions: Sessions,
  frozen: Frozen[],
  openMonth: string,
): Promise<Traffic> {
  const { accountant } = sessions
  const { cookie: owner } = ownerOf(sessions, METERED)
  const get = (path: string, cookie: string): Probe => ({ path, options: { cookie }, status: 200 })
  const probes: Probe[] = [
    get('/auth/me', owner),
    get('/account', owner),
    get('/account/meters', owner),
    get('/notifications', owner),
    get('/periods', accountant),
    get(`/periods/${openMonth}`, accountant),
    get('/statements', accountant),
    ...sessions.managers.flatMap(({ cookie, houseId }) => [
      get(`/houses/${houseId}`, cookie),
      get(`/houses/${houseId}/anomalies`, cookie),
      get(`/houses/${houseId}/heat`, cookie),
    ]),
    // Closed receipts must stay the same bytes all along.
    ...frozen.slice(-6).map(({ path, cookie, text }) => ({ ...get(path, cookie), text })),
    {
      path: '/auth/locale',
      options: { method: 'PUT', cookie: owner, body: { locale: 'uk' } },
      status: 200,
    },
    {
      path: `/periods/${openMonth}/calculation`,
      options: { method: 'POST', cookie: accountant },
      status: 202,
    },
  ]
  const pages: Probe[] = [
    get('/account', owner),
    get(`/accounting/${openMonth}`, accountant),
    ...(await managerPages(sessions)).map(({ path, cookie }) => get(path, cookie)),
  ]

  const replacing = new Set<string>()
  const problems: string[] = []
  let sent = 0
  let running = true
  const isRunning = (): boolean => running
  const loop = async (port: number, service: string | null, list: Probe[]): Promise<void> => {
    while (isRunning()) {
      for (const { path, options, status, text } of list) {
        if (!isRunning()) return
        const excused = (): boolean => service !== null && replacing.has(service)
        const before = excused()
        const what = `${options.method ?? 'GET'} ${path} on port ${String(port)}`
        try {
          const answer = await call(path, { ...options, port })
          sent += 1
          if (answer.status !== status) {
            problems.push(`${what}: ${String(answer.status)} ${answer.text.slice(0, 300)}`)
          } else if (text !== undefined && answer.text !== text) {
            problems.push(`${what}: the closed receipt changed`)
          }
        } catch (error) {
          if (!before && !excused()) problems.push(`${what}: ${String(error)}`)
        }
        await sleep(40)
      }
    }
  }
  const loops = [
    loop(BALANCER, null, probes),
    loop(COPIES['api-1'], 'api-1', probes),
    loop(COPIES['api-2'], 'api-2', probes),
    loop(WEB, null, pages),
  ]
  return {
    replacing,
    async stop() {
      running = false
      await Promise.all(loops)
      return { sent, problems }
    },
  }
}

/** Where `/` sends each manager. */
export async function managerPages(
  sessions: Sessions,
): Promise<{ path: string; cookie: string }[]> {
  const pages: { path: string; cookie: string }[] = []
  for (const { cookie } of sessions.managers) {
    const { status, location } = await call('/', { port: WEB, cookie })
    if (location === '') throw new Error(`no house page for a manager: ${String(status)}`)
    pages.push({ path: new URL(location, 'http://localhost').pathname, cookie })
  }
  return pages
}
