import type { Change } from '../lib/git.ts'

const TEST_FILE = /\.(test|spec)\.tsx?$/
// Blank lines, comments and imports state no expected value; any other removed line may.
const NEUTRAL = /^-\s*($|\/\/|\/\*|\*|import\s)/
const LOG = 'docs/test-changes.md'

/**
 * A removed or rewritten line of an existing test needs a record in the log within the same commit.
 * The rule is wider than "an expected value changed": such a value can sit on any line.
 */
export function checkTestChanges(changes: Change[]): string[] {
  const problems: string[] = []
  for (const { where, diff } of changes) {
    const blocks = diff.split(/^diff --git /m).slice(1)
    const pathOf = (block: string): string => {
      const [header = ''] = block.split('\n')
      return header.slice(header.indexOf(' b/') + 3)
    }
    if (blocks.some((block) => pathOf(block) === LOG)) continue
    for (const block of blocks.filter((candidate) => TEST_FILE.test(pathOf(candidate)))) {
      const removed = block
        .split('\n')
        .filter((line) => line.startsWith('-') && !line.startsWith('---'))
      if (removed.some((line) => !NEUTRAL.test(line))) {
        problems.push(`${where}: ${pathOf(block)} changes existing test lines without ${LOG}`)
      }
    }
  }
  return problems
}
