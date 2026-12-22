import { matchesGlob } from 'node:path'

/** Everything the repository may contain. A new kind of file is added here on purpose. */
const ALLOWED = [
  // root
  '{package.json,pnpm-workspace.yaml,pnpm-lock.yaml,README.md,.gitignore,.gitattributes}',
  '{tsconfig.json,tsconfig.base.json,eslint.config.mjs,vitest.config.ts,stryker.config.mjs}',
  'docs/test-assignment-32.md',
  'docs/test-changes.md',
  'docs/adr/[0-9][0-9][0-9][0-9]-*.md',
  'scripts/**/*.ts',
  // packages
  'apps/{web,api,worker}/{package.json,tsconfig.json}',
  'apps/web/messages/{uk,en}.json',
  'packages/{contracts,domain,db}/{package.json,tsconfig.json}',
  'packages/{contracts,domain,db}/src/**/*.ts',
  'packages/contracts/openapi.json',
]

// Names fixed by a tool or a convention, exempt from kebab-case.
const FIXED_NAMES = /^(README\.md|Dockerfile)$/
// `[house]` and `(group)` are Next.js route segments.
const KEBAB = /^(\.?[a-z0-9]+([.-][a-z0-9]+)*|\[[a-z]+\]|\([a-z]+\))$/

export function checkFiles(files: string[]): string[] {
  const problems: string[] = []
  for (const file of files) {
    if (!ALLOWED.some((pattern) => matchesGlob(file, pattern))) {
      problems.push(`${file}: not in the list of allowed paths`)
    }
    if (!file.split('/').every((part) => KEBAB.test(part) || FIXED_NAMES.test(part))) {
      problems.push(`${file}: name is not kebab-case`)
    }
  }
  return problems
}
