import { createLogger, errorFields } from '@kvartplata/db'
import { loadConfig } from './config/config.ts'
import { startWorker } from './worker.ts'

try {
  const worker = startWorker(loadConfig())
  const stop = (): void => {
    void worker.close()
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
} catch (error) {
  const message = error instanceof Error && error.message.startsWith('invalid configuration')
  createLogger('info').fatal(errorFields(error), message ? error.message : 'the worker did not start')
  process.exitCode = 1
}
