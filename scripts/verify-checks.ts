import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderOpenApi } from '@kvartplata/contracts'
import { checkFiles } from './checks/files.ts'
import { checkForbidden } from './checks/forbidden.ts'
import { checkHistory } from './checks/history.ts'
import { checkMessages } from './checks/messages.ts'
import { checkMigrations } from './checks/migrations.ts'
import { checkOpenApi } from './checks/openapi.ts'
import { checkRawSql } from './checks/raw-sql.ts'
import { checkTestChanges } from './checks/test-changes.ts'
import { checkVersions } from './checks/versions.ts'
import { changes, commits, projectFiles } from './lib/git.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path: string): string => readFileSync(join(root, path), 'utf8')
const json = (path: string): Record<string, unknown> =>
  JSON.parse(read(path)) as Record<string, unknown>

const files = projectFiles(root)
const history = changes(root)
const manifests = files
  .filter((file) => file.endsWith('package.json'))
  .map((path) => ({ path, json: json(path) }))

const sources = files.map((path) => ({ path, text: read(path) }))

const results: Record<string, string[]> = {
  versions: checkVersions(manifests, files),
  files: checkFiles(files),
  forbidden: checkForbidden(sources),
  'raw-sql': checkRawSql(sources),
  messages: checkMessages(json('apps/web/messages/uk.json'), json('apps/web/messages/en.json')),
  openapi: checkOpenApi(read('packages/contracts/openapi.json'), renderOpenApi()),
  migrations: checkMigrations(history),
  'test-changes': checkTestChanges(history),
  history: checkHistory(commits(root)),
}

for (const [name, problems] of Object.entries(results)) {
  process.stdout.write(`check ${name}: ${problems.length === 0 ? 'ok' : 'FAILED'}\n`)
  for (const problem of problems) process.stdout.write(`  ${problem}\n`)
}
if (Object.values(results).some((problems) => problems.length > 0)) process.exitCode = 1
