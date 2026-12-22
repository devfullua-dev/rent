import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis'

export const POSTGRES_IMAGE = 'postgres:17.10-alpine'
export const REDIS_IMAGE = 'redis:8.4-alpine'

/**
 * Testcontainers gives Docker a fixed 30 seconds to bind a port, which a loaded machine can miss;
 * only that failure is tried again.
 */
export async function onSlowPorts<T>(start: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await start()
    } catch (error) {
      const slow = error instanceof Error && error.message.includes('container ports to be bound')
      if (!slow || attempt >= attempts) throw error
    }
  }
}

export const startPostgres = (): Promise<StartedPostgreSqlContainer> =>
  onSlowPorts(() => new PostgreSqlContainer(POSTGRES_IMAGE).start())

export const startRedis = (): Promise<StartedRedisContainer> =>
  onSlowPorts(() => new RedisContainer(REDIS_IMAGE).start())
