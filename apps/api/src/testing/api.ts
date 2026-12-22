import { createLogger, deriveId, later } from '@kvartplata/db'
import type { Database } from '@kvartplata/db'
import { createClock } from '@kvartplata/db'
import { createApp } from '../app.ts'
import { loadConfig } from '../config/config.ts'

export interface Answer {
  status: number
  body: unknown
  headers: Headers
}

export interface Client {
  call: (
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => Promise<Answer>
  get: (path: string) => Promise<Answer>
  post: (path: string, body?: unknown) => Promise<Answer>
}

export interface TestApi {
  url: string
  /** Log lines, parsed. */
  logs: Record<string, unknown>[]
  anonymous: Client
  /** A client with a session of this user. */
  signIn: (userId: string) => Promise<Client>
  close: () => Promise<void>
}

function client(url: string, cookie: string): Client {
  const call: Client['call'] = async (method, path, body, headers = {}) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        ...(cookie !== '' && { cookie }),
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    })
    const text = await response.text()
    return {
      status: response.status,
      body: text === '' ? undefined : (JSON.parse(text) as unknown),
      headers: response.headers,
    }
  }
  return {
    call,
    get: (path) => call('GET', path),
    post: (path, body) => call('POST', path, body),
  }
}

/** A copy of the API on a free port, with the shifted clock switched on. */
export async function startApi(
  environment: { DATABASE_URL: string; REDIS_URL: string } & Record<string, string>,
): Promise<TestApi> {
  const logs: Record<string, unknown>[] = []
  const logger = createLogger('debug', {
    write: (line: string) => {
      logs.push(JSON.parse(line) as Record<string, unknown>)
    },
  })
  const config = loadConfig({
    CLOCK_OFFSET_ENABLED: 'true',
    CLOCK_SECRET: 'test-clock-secret-0000',
    COOKIE_SECURE: 'false',
    DB_POOL_SIZE: '4',
    DISPATCH_INTERVAL_MS: '100',
    DISPATCH_LEASE_MS: '1000',
    REMINDER_TICK_MS: '1000',
    ...environment,
  })
  const app = await createApp(config, logger)
  await app.listen(0, '127.0.0.1')
  const url = await app.getUrl()
  return {
    url,
    logs,
    anonymous: client(url, ''),
    signIn: async (userId) => {
      const answer = await client(url, '').post('/auth/session', { userId })
      const cookie = answer.headers.get('set-cookie')?.split(';')[0]
      if (answer.status !== 201 || cookie === undefined) {
        throw new Error(`sign-in failed: ${String(answer.status)}`)
      }
      return client(url, cookie)
    },
    close: () => app.close(),
  }
}

/** Ids of the seed, derived the same way as the seed derives them. */
export const SEED = {
  user: (key: string): string => deriveId('user', key),
  house: (number: number): string => deriveId('house', number),
  /** 1..80 over both houses. */
  apartment: (index: number): string => deriveId('apartment', index),
  account: (number: string): string => deriveId('account', number),
  /** `C-0001` cold, `H-0001` hot. */
  meter: (serial: string): string => deriveId('meter', serial),
}

/** Moves the shifted clock so that it shows `target` now. */
export async function setTime(database: Database, target: Date): Promise<void> {
  const clock = createClock(database.db, { offsetEnabled: true })
  await clock.setOffset(target.getTime() - later(clock.system(), 0).getTime())
}
