import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api'
import { describe, expect, it } from 'vitest'
import * as schema from './index.ts'

// The package's own types need drivers that are not installed, so the two functions are
// described here by what this test uses.
interface Snapshot {
  id: string
}
const snapshotOf: (imports: Record<string, unknown>, previous: string) => Snapshot =
  generateDrizzleJson
const statements: (from: Snapshot, to: Snapshot) => Promise<string[]> = generateMigration

const meta = join(import.meta.dirname, '../sql/migrations/meta')
const read = (file: string): unknown => JSON.parse(readFileSync(join(meta, file), 'utf8'))

describe('schema and migrations', () => {
  it('do not differ: drizzle-kit would generate nothing', async () => {
    const journal = read('_journal.json') as { entries: { idx: number }[] }
    const index = String(journal.entries.at(-1)?.idx).padStart(4, '0')
    const last = read(`${index}_snapshot.json`) as Snapshot
    await expect(statements(last, snapshotOf(schema, last.id))).resolves.toEqual([])
  })
})
