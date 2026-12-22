import { AsyncLocalStorage } from 'node:async_hooks'
import { pino, type DestinationStream, type Logger } from 'pino'

export type { Logger }

const requests = new AsyncLocalStorage<string>()

/** Everything logged while `work` runs, however deep, carries this request id. */
export function withRequestId<T>(requestId: string, work: () => T): T {
  return requests.run(requestId, work)
}

export function currentRequestId(): string {
  return requests.getStore() ?? 'system'
}

export function createLogger(level: string, destination?: DestinationStream): Logger {
  const options = { level, mixin: () => ({ requestId: currentRequestId() }), base: null }
  return destination ? pino(options, destination) : pino(options)
}

/** What may be logged of an unexpected error: never its message, which can quote parameters. */
export function errorFields(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { errorName: typeof error }
  const cause = error.cause as { code?: unknown } | undefined
  const code = (error as { code?: unknown }).code ?? cause?.code
  return {
    errorName: error.name,
    ...(typeof code === 'string' && { errorCode: code }),
    stack: error.stack?.split('\n').filter((line) => line.startsWith('    at ')),
  }
}
