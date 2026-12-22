import { readFileSync } from 'node:fs'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import { parseExceptions } from './scripts/lint/default-export-exceptions.ts'
import { noCrossPackageRelative } from './scripts/lint/no-cross-package-relative.ts'
import { noJsxStrings } from './scripts/lint/no-jsx-strings.ts'

const defaultExportFiles = parseExceptions(
  readFileSync(new URL('docs/adr/0002-default-export-exceptions.md', import.meta.url), 'utf8'),
)
const clockFiles = ['packages/db/src/clock/**']
const configFiles = ['apps/*/src/config/**']

const bans = {
  doubleCast: [
    {
      selector: 'TSAsExpression > TSAsExpression[typeAnnotation.type="TSUnknownKeyword"]',
      message: 'Double cast through unknown is banned.',
    },
  ],
  clock: [
    { selector: 'NewExpression[callee.name="Date"]', message: 'Only the clock module reads time.' },
    { selector: 'CallExpression[callee.name="Date"]', message: 'Only the clock module reads time.' },
    {
      selector: 'MemberExpression[object.name="Date"][property.name="now"]',
      message: 'Only the clock module reads time.',
    },
    // These read the current time without naming Date.
    {
      selector: 'NewExpression[callee.name="TZDate"][arguments.length<2]',
      message: 'Only the clock module reads time.',
    },
    {
      selector: 'CallExpression[callee.object.name="TZDate"][callee.property.name="tz"][arguments.length<2]',
      message: 'Only the clock module reads time.',
    },
    {
      selector:
        'ImportSpecifier[imported.name=/^((startOf|endOf)(Today|Tomorrow|Yesterday)|is(Today|Tomorrow|Yesterday|Past|Future|This[A-Za-z]+)|constructNow|formatDistanceToNow(Strict)?)$/]',
      message: 'Only the clock module reads time.',
    },
  ],
  staticImports: [
    { selector: 'ImportExpression', message: 'Static imports only: boundaries are checked on them.' },
  ],
  env: [
    {
      selector: 'MemberExpression[object.name="process"][property.name="env"]',
      message: 'Only the configuration module reads the environment.',
    },
    {
      selector: 'VariableDeclarator[init.name="process"]',
      message: 'Only the configuration module reads the environment.',
    },
    {
      selector: 'ImportDeclaration[source.value=/^(node:)?process$/]',
      message: 'Only the configuration module reads the environment.',
    },
  ],
  defaultExport: [
    { selector: 'ExportDefaultDeclaration', message: 'Default export is not listed in ADR 0002.' },
    {
      selector: 'ExportSpecifier[exported.name="default"]',
      message: 'Default export is not listed in ADR 0002.',
    },
  ],
}

const restricted = (...allowed) => [
  'error',
  ...Object.entries(bans)
    .filter(([name]) => !allowed.includes(name))
    .flatMap(([, list]) => list),
]

const forbidImports = (regex, message) => [
  'error',
  { patterns: [{ regex, message }] },
]

export default tseslint.config(
  { ignores: ['**/node_modules/**', '.claude/**', '**/dist/**', '**/.next/**', 'coverage/**', 'reports/**', '.stryker-tmp/**', '.local/**'] },
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.mjs', 'stryker.config.mjs'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: { noInlineConfig: true },
    plugins: {
      local: {
        rules: {
          'no-cross-package-relative': noCrossPackageRelative,
          'no-jsx-strings': noJsxStrings,
        },
      },
    },
    rules: {
      'local/no-cross-package-relative': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-ignore': true, 'ts-expect-error': true, 'ts-nocheck': true },
      ],
      'no-restricted-syntax': restricted(),
    },
  },
  { files: ['**/*.mjs'], ...tseslint.configs.disableTypeChecked },
  { files: clockFiles, rules: { 'no-restricted-syntax': restricted('clock') } },
  { files: configFiles, rules: { 'no-restricted-syntax': restricted('env') } },
  { files: defaultExportFiles, rules: { 'no-restricted-syntax': restricted('defaultExport') } },
  {
    files: ['apps/web/**'],
    rules: {
      'local/no-jsx-strings': 'error',
      'no-restricted-imports': forbidImports(
        '^@kvartplata/(db|domain|api|worker)(/|$)',
        'web talks to the API and imports only contracts.',
      ),
    },
  },
  {
    files: ['apps/api/**'],
    rules: {
      // Nest modules and controllers are classes that only carry decorators, and its option types
      // are classes that are written as plain objects.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
      'no-restricted-imports': forbidImports('^@kvartplata/worker(/|$)', 'api must not import worker.'),
    },
  },
  {
    files: ['apps/worker/**'],
    rules: { 'no-restricted-imports': forbidImports('^@kvartplata/api(/|$)', 'worker must not import api.') },
  },
  {
    files: ['packages/contracts/**'],
    rules: { 'no-restricted-imports': forbidImports('^@kvartplata/', 'contracts depend on no package.') },
  },
  {
    files: ['packages/domain/**'],
    rules: {
      'no-restricted-imports': forbidImports(
        '^(?!\\.|@kvartplata/contracts$|date-fns(/|$)|@date-fns/tz$)',
        'domain depends only on contracts.',
      ),
      'no-restricted-globals': ['error', 'process', 'fetch', 'setTimeout', 'setInterval', 'performance'],
    },
  },
  {
    files: ['packages/domain/**/*.test.ts'],
    rules: {
      'no-restricted-imports': forbidImports(
        '^(?!\\.|@kvartplata/contracts$|date-fns(/|$)|@date-fns/tz$|vitest$|fast-check$)',
        'domain tests use only contracts and the test tools.',
      ),
    },
  },
)
