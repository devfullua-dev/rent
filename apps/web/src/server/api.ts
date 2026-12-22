import 'server-only'
import { randomUUID } from 'node:crypto'
import { problemSchema, ROUTES, type Problem, type RouteName } from '@kvartplata/contracts'
import { cookies, headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import type { z } from 'zod'
import { loadConfig } from '../config/config.ts'
import { logger } from './logger.ts'

export const SESSION_COOKIE = 'kv_session'

type Route<Name extends RouteName> = (typeof ROUTES)[Name]
export type Body<Name extends RouteName> =
  Route<Name> extends { body: infer Schema extends z.ZodType } ? z.input<Schema> : never
export type Answer<Name extends RouteName> =
  Route<Name>['response'] extends { schema: infer Schema extends z.ZodType }
    ? z.output<Schema>
    : undefined

export interface CallOptions<Name extends RouteName> {
  params?: Record<string, string>
  body?: Body<Name>
}

export type Failure = Pick<Problem, 'fields' | 'blockers' | 'lines'> & {
  ok: false
  status: number
  /** `type` of the problem without its prefix, or `unavailable` when nothing usable came. */
  code: string
}
export type Result<Data> = { ok: true; data: Data; setCookie: string | null } | Failure

/** One id per incoming request: it goes to the API and to every job the request starts. */
export const requestId = cache(async (): Promise<string> => {
  const given = (await headers()).get('x-request-id')
  return given !== null && /^[A-Za-z0-9-]{8,64}$/.test(given) ? given : randomUUID()
})

export async function sessionToken(): Promise<string | undefined> {
  const value = (await cookies()).get(SESSION_COOKIE)?.value
  // A damaged cookie is a signed-out user, not an error.
  return value !== undefined && /^[\w-]{1,128}$/.test(value) ? value : undefined
}

function path(template: string, params: Record<string, string>): string {
  return template.replaceAll(/\{(\w+)\}/g, (_, name: string) =>
    encodeURIComponent(params[name] ?? ''),
  )
}

/** The request itself, without anything of the incoming one: usable inside a cached loader. */
export async function send<Name extends RouteName>(
  name: Name,
  options: CallOptions<Name>,
  context: { token: string | undefined; id: string },
): Promise<Result<Answer<Name>>> {
  const route = ROUTES[name]
  const failure = (status: number, code: string): Failure => ({ ok: false, status, code })
  const sent: Record<string, string> = { 'x-request-id': context.id }
  if (context.token !== undefined) sent.cookie = `${SESSION_COOKIE}=${context.token}`
  if (options.body !== undefined) sent['content-type'] = 'application/json'
  let answer: Response
  let json: unknown
  try {
    answer = await fetch(new URL(path(route.path, options.params ?? {}), loadConfig().API_URL), {
      method: route.method.toUpperCase(),
      headers: sent,
      body: options.body === undefined ? null : JSON.stringify(options.body),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
    const content = await answer.text()
    json = content === '' || !answer.headers.get('content-type')?.includes('json')
      ? undefined
      : (JSON.parse(content) as unknown)
  } catch (error) {
    const kind = error instanceof Error ? error.name : 'unknown'
    logger().error({ requestId: context.id, route: route.path, kind }, 'api unreachable')
    return failure(503, 'unavailable')
  }
  logger().info(
    { requestId: context.id, route: route.path, status: answer.status },
    'api answered',
  )
  if (!answer.ok) {
    if (answer.status === 413) return failure(413, 'payload-too-large')
    const problem = problemSchema.safeParse(json)
    if (!problem.success) return failure(answer.status, 'unavailable')
    const { type, fields, blockers, lines } = problem.data
    return {
      ...failure(answer.status, type.slice(type.lastIndexOf(':') + 1)),
      ...(fields && { fields }),
      ...(blockers && { blockers }),
      ...(lines && { lines }),
    }
  }
  const schema = 'schema' in route.response ? route.response.schema : undefined
  const parsed = schema?.safeParse(json)
  if (parsed && !parsed.success) {
    logger().error({ requestId: context.id, route: route.path }, 'answer breaks the contract')
    return failure(502, 'unavailable')
  }
  return {
    ok: true,
    data: parsed?.data as Answer<Name>,
    setCookie: answer.headers.get('set-cookie'),
  }
}

export async function call<Name extends RouteName>(
  name: Name,
  options: CallOptions<Name> = {},
): Promise<Result<Answer<Name>>> {
  return send(name, options, { token: await sessionToken(), id: await requestId() })
}

/** What a page does with a refusal. */
export function refuse(failure: Failure): never {
  if (failure.status === 401) redirect('/login')
  if (failure.status === 403 || failure.status === 404 || failure.status === 400) notFound()
  throw new Error(`api: ${failure.code}`)
}

/** Data of a page. */
export async function read<Name extends RouteName>(
  name: Name,
  options: CallOptions<Name> = {},
): Promise<Answer<Name>> {
  const result = await call(name, options)
  if (!result.ok) refuse(result)
  return result.data
}
