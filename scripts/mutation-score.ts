import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mutationScore, type MutationReport } from './lib/score.ts'

const path = join(import.meta.dirname, '../reports/mutation/mutation.json')
const score = mutationScore(JSON.parse(readFileSync(path, 'utf8')) as MutationReport)
process.stdout.write(`mutation score without timeouts: ${score.toFixed(2)}% (required: 85%)\n`)
if (score < 85) process.exitCode = 1
