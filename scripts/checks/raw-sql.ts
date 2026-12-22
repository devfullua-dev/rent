import type { Source } from './forbidden.ts'

const HOME = 'packages/db/src/sql/'

// Ways to write a statement by hand: Drizzle's tag and raw helper, or the driver directly.
const RAW: RegExp[] = [
  /import\s*(type\s*)?\{[^}]*(?<![\w$])sql(?![\w$])[^}]*\}\s*from\s*'drizzle-orm[^']*'/,
  /\.execute\(/,
  /\.query\(/,
  /\.unsafe\(/,
]

const COMMENT = /^\s*(--|\/\/|\/\*\*?)/m

/** Raw SQL lives in one folder of the db package, and every file there says why it is needed. */
export function checkRawSql(sources: Source[]): string[] {
  const problems: string[] = []
  for (const { path, text } of sources) {
    if (!/^(apps|packages)\/.+\.(ts|tsx|sql)$/.test(path)) continue
    if (path.startsWith(HOME)) {
      if (!COMMENT.test(text)) problems.push(`${path}: raw SQL without a comment saying why`)
    } else if (path.endsWith('.sql') || RAW.some((pattern) => pattern.test(text))) {
      problems.push(`${path}: raw SQL outside ${HOME}`)
    }
  }
  return problems
}
