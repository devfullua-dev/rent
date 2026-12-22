import type { Logger } from '@kvartplata/db'
import type { LoggerService } from '@nestjs/common'

/** Sends the framework's own messages through pino, so every line is JSON with a request id. */
export function nestLogger(logger: Logger): LoggerService {
  const text = (message: unknown): string =>
    typeof message === 'string' ? message : 'framework message'
  return {
    log: (message: unknown) => {
      logger.debug(text(message))
    },
    warn: (message: unknown) => {
      logger.warn(text(message))
    },
    error: (message: unknown) => {
      logger.error(text(message))
    },
  }
}
