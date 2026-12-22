export interface Source {
  path: string
  text: string
}

// Assembled from parts so that this file does not report itself.
const BANNED: [string, RegExp][] = [
  ['lint disable comment', new RegExp(['eslint', 'disable'].join('-'))],
  ['TypeScript suppression', new RegExp(`@ts-(${['ignore', 'expect-error', 'nocheck'].join('|')})`)],
  [
    'skipped or focused test',
    new RegExp(`\\b(it|test|describe|suite)(\\.\\w+)*\\.(${['skip', 'only', 'todo'].join('|')})\\b`),
  ],
  ['unfinished test', new RegExp(['\\btest(\\.\\w+)*\\.fix', 'me\\b'].join(''))],
]

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|css)$/

export function checkForbidden(sources: Source[]): string[] {
  const problems: string[] = []
  for (const { path, text } of sources) {
    if (!CODE.test(path)) continue
    text.split('\n').forEach((line, index) => {
      for (const [what, pattern] of BANNED) {
        if (pattern.test(line)) problems.push(`${path}:${String(index + 1)}: ${what}`)
      }
    })
  }
  return problems
}
