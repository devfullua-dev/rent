import type { TestProject } from 'vitest/node'
import { openDatabase } from '../client.ts'
import { migrateDatabase } from '../migrate.ts'
import { seedDatabase } from '../seed/seed.ts'
import { createDatabaseFrom, createEmptyDatabase } from '../sql/testing.ts'
import { startPostgres, startRedis } from './containers.ts'
import { urlOf } from './database.ts'

declare module 'vitest' {
  export interface ProvidedContext {
    postgresUrl: string
    redisUrl: string
  }
}

/** One PostgreSQL and one Redis for the whole run, with a migrated and a seeded template. */
export async function setup(project: TestProject): Promise<() => Promise<void>> {
  const [postgres, redis] = await Promise.all([startPostgres(), startRedis()])
  const url = postgres.getConnectionUri()
  const admin = openDatabase(url, () => undefined)
  await createEmptyDatabase(admin.db, 'migrated')
  await migrateDatabase(urlOf(url, 'migrated'))
  await createDatabaseFrom(admin.db, 'seeded', 'migrated')
  const seeded = openDatabase(urlOf(url, 'seeded'), () => undefined)
  await seedDatabase(seeded.db)
  await seeded.close()
  await admin.close()
  project.provide('postgresUrl', url)
  project.provide('redisUrl', redis.getConnectionUrl())
  return async () => {
    await Promise.all([postgres.stop(), redis.stop()])
  }
}
