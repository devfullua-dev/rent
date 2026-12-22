import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from './schema/index.ts'

export type Db = NodePgDatabase<typeof schema>
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
export interface Database {
  db: Db
  close: () => Promise<void>
}

export function openDatabase(url: string, onError: (error: Error) => void, max = 10): Database {
  const pool = new Pool({ connectionString: url, max })
  // An idle connection dropped by the server must not bring the process down.
  pool.on('error', onError)
  return { db: drizzle(pool, { schema }), close: () => pool.end() }
}
