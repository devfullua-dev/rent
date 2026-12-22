import { randomUUID } from 'node:crypto'
import { openDatabase, type Database } from '../client.ts'
import { createDatabaseFrom } from '../sql/testing.ts'

export function urlOf(url: string, database: string): string {
  const result = new URL(url)
  result.pathname = `/${database}`
  return result.toString()
}

export interface TestDatabase extends Database {
  url: string
}

/** A database of its own for one test. */
export async function cloneDatabase(
  adminUrl: string,
  template: 'migrated' | 'seeded',
): Promise<TestDatabase> {
  const name = `t_${randomUUID().replaceAll('-', '')}`
  const admin = openDatabase(adminUrl, () => undefined)
  await createDatabaseFrom(admin.db, name, template)
  await admin.close()
  const url = urlOf(adminUrl, name)
  return { url, ...openDatabase(url, () => undefined) }
}
