import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Client } from 'pg'
import { lockMigrations } from './sql/locks.ts'

const migrationsFolder = join(import.meta.dirname, 'sql/migrations')

/** Applies pending migrations; copies starting together take turns. */
export async function migrateDatabase(url: string): Promise<void> {
  const client = new Client({ connectionString: url })
  await client.connect()
  try {
    const db = drizzle(client)
    await lockMigrations(db)
    await migrate(db, { migrationsFolder })
  } finally {
    // Ending the session releases the lock.
    await client.end()
  }
}
