import { matchesGlob } from 'node:path'

/** Everything the repository may contain. A new kind of file is added here on purpose. */
const ALLOWED = [
  // root
  '{package.json,pnpm-workspace.yaml,pnpm-lock.yaml,README.md,.gitignore,.gitattributes}',
  '{tsconfig.json,tsconfig.base.json,eslint.config.mjs,stryker.config.mjs}',
  '{vitest.config.ts,vitest.domain.config.ts}',
  'docs/test-assignment-32.md',
  'docs/test-changes.md',
  'docs/adr/[0-9][0-9][0-9][0-9]-*.md',
  '.env.example',
  '{.dockerignore,Dockerfile,compose.yaml,playwright.config.ts}',
  'infra/{nginx.conf,compose.e2e.yaml,compose.upgrade.yaml,migrate-and-seed.ts}',
  '{e2e,bench}/**/*.ts',
  'scripts/**/*.ts',
  'tests/**/*.integration.test.ts',
  // packages
  'apps/{web,api,worker}/{package.json,tsconfig.json}',
  'apps/web/messages/{uk,en}.json',
  'apps/web/next.config.ts',
  'apps/web/app/**/*.{ts,tsx,css}',
  'apps/web/src/**/*.{ts,tsx}',
  'packages/{contracts,domain,db}/{package.json,tsconfig.json}',
  'packages/{contracts,domain,db}/src/**/*.ts',
  'apps/{api,worker}/src/**/*.ts',
  'packages/contracts/openapi.json',
  'packages/db/drizzle.config.ts',
  'packages/db/src/seed/statement-sample.csv',
  'packages/db/src/sql/migrations/*.sql',
  'packages/db/src/sql/migrations/meta/{_journal.json,*_snapshot.json}',
]

// Names fixed by a tool or a convention, exempt from kebab-case.
const FIXED_NAMES = /^(README\.md|Dockerfile)$/
// drizzle-kit names its own files.
const GENERATED = 'packages/db/src/sql/migrations/'
// `[house]` and `(group)` are Next.js route segments.
const KEBAB = /^(\.?[a-z0-9]+([.-][a-z0-9]+)*|\[[a-z]+\]|\([a-z]+\))$/

export function checkFiles(files: string[]): string[] {
  const problems: string[] = []
  for (const file of files) {
    if (!ALLOWED.some((pattern) => matchesGlob(file, pattern))) {
      problems.push(`${file}: not in the list of allowed paths`)
    }
    const kebab = file.split('/').every((part) => KEBAB.test(part) || FIXED_NAMES.test(part))
    if (!file.startsWith(GENERATED) && !kebab) {
      problems.push(`${file}: name is not kebab-case`)
    }
  }
  return problems
}
