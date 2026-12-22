import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'
import { parseExceptions } from './default-export-exceptions.ts'

const eslint = new ESLint({ overrideConfig: [tseslint.configs.disableTypeChecked] })

async function rulesFor(filePath: string, code: string): Promise<string[]> {
  const results = await eslint.lintText(code, { filePath })
  return results.flatMap((result) => result.messages.map((message) => message.ruleId ?? 'parse'))
}

describe('import boundaries', () => {
  it.each([
    ['apps/web/app/x.ts', '@kvartplata/db'],
    ['apps/web/app/x.ts', '@kvartplata/domain'],
    ['apps/api/src/x.ts', '@kvartplata/worker'],
    ['apps/worker/src/x.ts', '@kvartplata/api'],
    ['packages/contracts/src/x.ts', '@kvartplata/domain'],
    ['packages/domain/src/x.ts', '@kvartplata/db'],
    ['packages/domain/src/x.ts', 'ioredis'],
    ['packages/domain/src/x.ts', 'node:fs'],
  ])('%s may not import %s', async (file, module) => {
    const rules = await rulesFor(file, `import * as m from '${module}'\nexport { m }\n`)
    expect(rules).toContain('no-restricted-imports')
  })

  it('allows domain to import contracts', async () => {
    const code = "import * as m from '@kvartplata/contracts'\nexport { m }\n"
    expect(await rulesFor('packages/domain/src/x.ts', code)).toEqual([])
  })

  it('rejects a relative import into another package', async () => {
    const code = "export * from '../../../packages/db/src/index.ts'\n"
    expect(await rulesFor('apps/api/src/x.ts', code)).toContain('local/no-cross-package-relative')
  })
})

describe('banned syntax', () => {
  it.each([
    'export const a = new Date()',
    'export const a = Date.now()',
    'export const a = Date()',
    "export const a = new TZDate('Europe/Kyiv')",
    "export const a = TZDate.tz('Europe/Kyiv')",
    "import { isPast } from 'date-fns'\nexport { isPast }",
    "export const a = import('@kvartplata/db')",
    'export const a = process.env.X',
    'const { env } = process\nexport { env }',
    'export const a = 1 as unknown as string',
    'export default 1',
    'const a = 1\nexport { a as default }',
  ])('rejects %s', async (code) => {
    expect(await rulesFor('apps/api/src/x.ts', code)).toContain('no-restricted-syntax')
  })

  it('rejects explicit any even with an inline disable comment', async () => {
    const code = ['// eslint', 'disable-next-line\nexport const a: any = 1\n'].join('-')
    expect(await rulesFor('apps/api/src/x.ts', code)).toContain(
      '@typescript-eslint/no-explicit-any',
    )
  })

  it('lets the clock module read time and the config module read the environment', async () => {
    const clock = 'export const now = () => new Date()'
    expect(await rulesFor('packages/db/src/clock/x.ts', clock)).toEqual([])
    const env = 'export const port = process.env.PORT'
    expect(await rulesFor('apps/api/src/config/x.ts', env)).toEqual([])
  })

  it('allows a default export listed in the ADR', async () => {
    expect(await rulesFor('apps/web/app/page.tsx', 'export default 1')).toEqual([])
  })

  it('refuses an ADR without a list', () => {
    expect(() => parseExceptions('# empty')).toThrow()
  })
})
