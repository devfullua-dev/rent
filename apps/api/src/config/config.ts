import { z } from 'zod'

const whole = (fallback: number) =>
  z
    .string()
    .regex(/^\d{1,9}$/)
    .transform(Number)
    .default(fallback)
const flag = (fallback: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(fallback)
    .transform((value) => value === 'true')

export const configSchema = z
  .object({
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    PORT: whole(3001),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
    DB_POOL_SIZE: whole(10),
    COOKIE_SECURE: flag('true'),
    CLOCK_OFFSET_ENABLED: flag('false'),
    CLOCK_SECRET: z.string().min(16).optional(),
    DISPATCH_INTERVAL_MS: whole(1000),
    DISPATCH_LEASE_MS: whole(30_000),
    REMINDER_TICK_MS: whole(60_000),
  })
  .refine((env) => !env.CLOCK_OFFSET_ENABLED || env.CLOCK_SECRET !== undefined, {
    path: ['CLOCK_SECRET'],
    error: 'required when the clock offset is switched on',
  })

export type Config = z.infer<typeof configSchema>

/** Stops the start with the names of what is missing or wrong, never with the values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // An empty value, as in a copied .env.example, means "not set".
  const set = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''))
  const parsed = configSchema.safeParse(set)
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))]
    throw new Error(`invalid configuration: ${names.join(', ')}`)
  }
  return parsed.data
}
