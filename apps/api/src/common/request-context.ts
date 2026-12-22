import { randomUUID } from 'node:crypto'
import { withRequestId, type Logger } from '@kvartplata/db'

interface Incoming {
  method: string
  headers: Record<string, string | string[] | undefined>
  route?: { path?: string }
}

interface Outgoing {
  statusCode: number
  setHeader: (name: string, value: string) => void
  on: (event: 'finish', listener: () => void) => void
}

// The web sends its own id; anything else could forge log lines, so it is replaced.
const ACCEPTED = /^[A-Za-z0-9-]{8,64}$/

/** Gives every request its id and writes one line when it is answered. */
export function requestContext(logger: Logger) {
  return (request: Incoming, response: Outgoing, next: () => void): void => {
    const given = request.headers['x-request-id']
    const requestId = typeof given === 'string' && ACCEPTED.test(given) ? given : randomUUID()
    response.setHeader('x-request-id', requestId)
    withRequestId(requestId, () => {
      response.on('finish', () => {
        withRequestId(requestId, () => {
          // The template of the route, never the address: it carries identifiers.
          const route = request.route?.path ?? 'unmatched'
          logger.info({ method: request.method, route, status: response.statusCode }, 'request')
        })
      })
      next()
    })
  }
}
