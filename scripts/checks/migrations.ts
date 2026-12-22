import type { Change } from '../lib/git.ts'

const MIGRATION = /^packages\/db\/src\/sql\/migrations\/(?!meta\/_journal\.json$)/

/** A migration that reached the history is never edited, renamed or removed. */
export function checkMigrations(changes: Change[]): string[] {
  const problems: string[] = []
  for (const { where, diff } of changes) {
    for (const block of diff.split(/^diff --git /m).slice(1)) {
      const [header = ''] = block.split('\n')
      const path = header.slice(header.indexOf(' b/') + 3)
      if (MIGRATION.test(path) && !/^new file mode /m.test(block)) {
        problems.push(`${where}: existing migration ${path} was changed; add a new one`)
      }
    }
  }
  return problems
}
