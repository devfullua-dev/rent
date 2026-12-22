/** Requests with a session over fresh connections: a pooled one would blur which copy failed. */
import { request } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'

export const BALANCER = 3001
export const COPIES = { 'api-1': 3011, 'api-2': 3012 } as const
export const WEB = 3000
const CLOCK_SECRET = 'e2e-only-clock-secret'

export interface Answer {
  location: string
  status: number
  text: string
  cookie: string
}

export interface Call {
  method?: 'GET' | 'POST' | 'PUT'
  port?: number
  cookie?: string
  body?: unknown
  headers?: Record<string, string>
}

export function call(path: string, options: Call = {}): Promise<Answer> {
  const { method = 'GET', port = BALANCER, cookie, body } = options
  const payload = body === undefined ? undefined : JSON.stringify(body)
  const headers: Record<string, string> = { ...options.headers }
  if (cookie !== undefined) headers.cookie = cookie
  if (payload !== undefined) headers['content-type'] = 'application/json'
  return new Promise((resolve, reject) => {
    const sent = request(
      { host: '127.0.0.1', port, path, method, headers, agent: false, timeout: 20_000 },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('error', reject)
        response.on('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            text: Buffer.concat(chunks).toString('utf8'),
            cookie: response.headers['set-cookie']?.[0]?.split(';')[0] ?? '',
            location: response.headers.location ?? '',
          })
        })
      },
    )
    sent.on('timeout', () => sent.destroy(new Error(`no answer: ${method} ${path}`)))
    sent.on('error', reject)
    sent.end(payload)
  })
}

export async function expectStatus(
  status: number,
  path: string,
  options: Call = {},
): Promise<Answer> {
  const answer = await call(path, options)
  if (answer.status !== status) {
    const what = `${options.method ?? 'GET'} ${path} on port ${String(options.port ?? BALANCER)}`
    throw new Error(`${what}: ${String(answer.status)} ${answer.text.slice(0, 500)}`)
  }
  return answer
}

/** Reads an answer through the contract of its route. */
export async function read<T>(
  schema: { parse(value: unknown): T },
  path: string,
  cookie: string,
  port = BALANCER,
): Promise<T> {
  const { text } = await expectStatus(200, path, { cookie, port })
  return schema.parse(JSON.parse(text))
}

export async function eventually(what: string, check: () => Promise<boolean>): Promise<void> {
  const until = performance.now() + 120_000
  for (;;) {
    if (await check()) return
    if (performance.now() > until) throw new Error(`timed out waiting for ${what}`)
    await sleep(500)
  }
}

export async function setClock(now: string): Promise<void> {
  const headers = { 'x-test-secret': CLOCK_SECRET }
  await expectStatus(204, '/test/clock', { method: 'PUT', body: { now }, headers })
}
