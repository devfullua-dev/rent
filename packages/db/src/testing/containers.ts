import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis'

export const POSTGRES_IMAGE = 'postgres:17.10-alpine'
export const REDIS_IMAGE = 'redis:8.4-alpine'

export const startPostgres = (): Promise<StartedPostgreSqlContainer> =>
  new PostgreSqlContainer(POSTGRES_IMAGE).start()

export const startRedis = (): Promise<StartedRedisContainer> =>
  new RedisContainer(REDIS_IMAGE).start()
