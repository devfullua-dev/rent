import { createLogger, errorFields } from '@kvartplata/db'
import { createApp } from './app.ts'
import { loadConfig } from './config/config.ts'

try {
  const config = loadConfig()
  const app = await createApp(config)
  await app.listen(config.PORT)
} catch (error) {
  // A wrong configuration is said by name; anything else without its message.
  const message = error instanceof Error && error.message.startsWith('invalid configuration')
  createLogger('info').fatal(errorFields(error), message ? error.message : 'the API did not start')
  process.exitCode = 1
}
