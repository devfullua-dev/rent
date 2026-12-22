import 'server-only'
import pino from 'pino'
import { loadConfig } from '../config/config.ts'

let instance: pino.Logger | undefined

export function logger(): pino.Logger {
  instance ??= pino({ level: loadConfig().LOG_LEVEL, base: { app: 'web' } })
  return instance
}
