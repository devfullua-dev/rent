import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { changes, commits, git, projectFiles } from '../lib/git.ts'
import { checkFiles } from './files.ts'
import { checkForbidden } from './forbidden.ts'
import { checkHistory } from './history.ts'
import { checkMessages } from './messages.ts'
import { checkMigrations } from './migrations.ts'
import { checkOpenApi } from './openapi.ts'
import { checkRawSql } from './raw-sql.ts'
import { checkTestChanges } from './test-changes.ts'
import { checkVersions } from './versions.ts'

// Banned words are assembled so that the repository scan does not find them here.
const word = (...parts: string[]): string => parts.join('')

const root = { packageManager: 'pnpm@1.0.0', engines: {} }

describe('checkVersions', () => {
  const run = (dependencies: object, files = ['pnpm-lock.yaml']): string[] =>
    checkVersions([{ path: 'package.json', json: { ...root, dependencies } }], files)

  it('accepts exact versions', () => {
    expect(run({ zod: '4.0.0', local: 'workspace:1.0.0' })).toEqual([])
  })

  it.each(['^1.0.0', '~1.0.0', '*', '1.x', 'latest', 'workspace:*'])('rejects %s', (version) => {
    expect(run({ zod: version })).toHaveLength(1)
  })

  it.each(['lodash', 'lodash.merge', '@prisma/client', 'swr', '@tanstack/react-query'])(
    'rejects %s',
    (name) => {
      expect(run({ [name]: '1.0.0' })).toHaveLength(1)
    },
  )

  it('rejects a second lockfile and a root without engines', () => {
    expect(run({}, ['pnpm-lock.yaml', 'apps/web/yarn.lock'])).toHaveLength(1)
    expect(checkVersions([{ path: 'package.json', json: {} }], ['pnpm-lock.yaml'])).toHaveLength(1)
  })
})

describe('checkFiles', () => {
  it.each(['notes.md', '.vscode/settings.json', 'docs/progress.md', 'packages/ui/package.json'])(
    'rejects %s',
    (file) => {
      expect(checkFiles([file])).not.toEqual([])
    },
  )

  it('rejects a name that is not kebab-case', () => {
    expect(checkFiles(['scripts/myFile.ts'])).toHaveLength(1)
  })

  it('accepts project files', () => {
    expect(checkFiles(['README.md', 'packages/domain/src/kyiv-time.ts'])).toEqual([])
  })
})

describe('checkFiles for the database package', () => {
  it('accepts the names drizzle-kit gives and no other file there', () => {
    const migrations = 'packages/db/src/sql/migrations'
    expect(checkFiles([`${migrations}/0000_init.sql`, `${migrations}/meta/_journal.json`])).toEqual(
      [],
    )
    expect(checkFiles([`${migrations}/notes.md`])).toHaveLength(1)
    expect(checkFiles(['packages/db/src/dump.sql'])).toHaveLength(1)
  })
})

describe('checkRawSql', () => {
  const run = (path: string, text: string): string[] => checkRawSql([{ path, text }])

  it.each([
    "import { eq, sql } from 'drizzle-orm'",
    "import {\n  sql,\n} from 'drizzle-orm'",
    "import { sql } from 'drizzle-orm/pg-core'",
    'await db.execute(statement)',
    "await client.query('select 1')",
    'await client.unsafe(text)',
  ])('rejects %s outside of the sql folder', (text) => {
    expect(run('packages/db/src/repositories/a.ts', text)).toHaveLength(1)
    expect(run('apps/api/src/a.ts', text)).toHaveLength(1)
  })

  it('rejects a stray SQL file and a file of the sql folder without a reason', () => {
    expect(run('packages/db/src/a.sql', '-- why\nselect 1')).toHaveLength(1)
    expect(run('packages/db/src/sql/a.sql', 'select 1')).toHaveLength(1)
    expect(run('packages/db/src/sql/a.sql', '-- why\nselect 1')).toEqual([])
    expect(run('packages/db/src/sql/a.ts', '/** why */\nawait db.execute(x)')).toEqual([])
  })

  it('leaves ordinary queries and scripts alone', () => {
    expect(run('packages/db/src/a.ts', "import { eq } from 'drizzle-orm'\ndb.query.users")).toEqual([])
    expect(run('scripts/a.ts', 'db.execute(x)')).toEqual([])
  })
})

describe('checkForbidden', () => {
  it.each([
    word('test.describe.', 'fixme(1)'),
    word('// eslint', '-disable'),
    word('// @ts', '-ignore'),
    word('it.', 'skip(1)'),
    word('describe.concurrent.', 'only(1)'),
    word('test.', 'todo(1)'),
    word('test.', 'fixme(1)'),
  ])('rejects %s', (text) => {
    expect(checkForbidden([{ path: 'a.ts', text }])).toHaveLength(1)
  })

  it('leaves documentation alone', () => {
    expect(checkForbidden([{ path: 'a.md', text: word('eslint', '-disable') }])).toEqual([])
  })
})

describe('checkMessages', () => {
  it('rejects different key sets and empty strings', () => {
    expect(checkMessages({ a: 'а' }, { b: 'b' })).toHaveLength(2)
    expect(checkMessages({ a: ' ' }, { a: 'a' })).toHaveLength(1)
    expect(checkMessages({ a: 'а' }, { a: 'a' })).toEqual([])
  })
})

describe('checkOpenApi', () => {
  it('fails on any difference', () => {
    expect(checkOpenApi('a', 'b')).toHaveLength(1)
  })
})

describe('checkHistory', () => {
  const commit = { hash: 'h', author: 'a <a@a>', message: 'feat: x' }

  it('rejects a second author, a free-form subject and a co-author trailer', () => {
    expect(checkHistory([commit, { ...commit, author: 'b <b@b>' }])).toHaveLength(1)
    expect(checkHistory([{ ...commit, message: 'did things' }])).toHaveLength(1)
    expect(checkHistory([{ ...commit, message: 'feat: x\n\nCo-Authored-By: b' }])).toHaveLength(1)
    expect(checkHistory([commit])).toEqual([])
  })
})

describe('checkTestChanges', () => {
  const diff = (...lines: string[]): { where: string; diff: string }[] => [
    { where: 'h', diff: ['diff --git a/x.test.ts b/x.test.ts', ...lines].join('\n') },
  ]

  it.each([
    '-    total: 12345,',
    '-const expected = 100',
    '-  it.each([1, 2])(',
  ])('requires a record for the removed line %s', (line) => {
    expect(checkTestChanges(diff(line))).toHaveLength(1)
  })

  it('ignores added lines, comments and imports', () => {
    expect(checkTestChanges(diff('+new', '-// note', "-import { a } from 'a'", '-'))).toEqual([])
  })
})

describe('checks over a real repository', () => {
  const repository = mkdtempSync(join(tmpdir(), 'kvartplata-check-'))
  afterAll(() => {
    rmSync(repository, { recursive: true, force: true })
  })

  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(repository, path)), { recursive: true })
    writeFileSync(join(repository, path), text)
  }
  const commit = (message: string): void => {
    git(repository, 'add', '-A')
    git(repository, 'commit', '-m', message)
  }
  const migration = 'packages/db/src/sql/migrations/0000_init.sql'

  it('reports edited migrations and silently changed expectations', () => {
    git(repository, 'init', '-b', 'main')
    git(repository, 'config', 'core.autocrlf', 'false')
    git(repository, 'config', 'user.name', 'a')
    git(repository, 'config', 'user.email', 'a@a')
    expect(changes(repository)).toEqual([])
    expect(commits(repository)).toEqual([])

    write(migration, 'create table a ();\n')
    write('a.test.ts', 'expect(1).toBe(1)\n')
    commit('feat: first')
    expect(checkMigrations(changes(repository))).toEqual([])
    expect(checkTestChanges(changes(repository))).toEqual([])
    expect(projectFiles(repository)).toEqual(['a.test.ts', migration])

    write('a.test.ts', 'expect(1).toBe(2)\n')
    write(migration, 'drop table a;\n')
    expect(checkTestChanges(changes(repository))).toHaveLength(1)
    expect(checkMigrations(changes(repository))).toHaveLength(1)

    write('docs/test-changes.md', 'a.test.ts: 1 -> 2\n')
    commit('fix: second')
    expect(checkTestChanges(changes(repository))).toEqual([])
    expect(checkMigrations(changes(repository))).toHaveLength(1)
  })
})
