import { execFileSync } from 'node:child_process'

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
}

const lines = (output: string): string[] => output.split('\n').filter((line) => line !== '')

export function hasCommits(cwd: string): boolean {
  return git(cwd, 'rev-list', '--all', '--max-count=1') !== ''
}

/** Tracked files and new files that are not ignored, i.e. everything a commit could pick up. */
export function projectFiles(cwd: string): string[] {
  return lines(git(cwd, 'ls-files', '--cached', '--others', '--exclude-standard'))
}

export interface Commit {
  hash: string
  author: string
  message: string
}

export function commits(cwd: string): Commit[] {
  if (!hasCommits(cwd)) return []
  return git(cwd, 'log', '--format=%H%x1f%an <%ae>%x1f%B%x1e')
    .split('\x1e')
    .map((record) => record.trim())
    .filter((record) => record !== '')
    .map((record) => {
      const [hash = '', author = '', message = ''] = record.split('\x1f')
      return { hash, author, message }
    })
}

export interface Change {
  /** Commit hash, or `working tree` for changes not committed yet. */
  where: string
  diff: string
}

export function changes(cwd: string): Change[] {
  if (!hasCommits(cwd)) return []
  const history = commits(cwd).map(({ hash }) => ({
    where: hash,
    diff: git(cwd, 'show', '--format=', '--no-renames', '--unified=0', hash),
  }))
  const pending = git(cwd, 'diff', 'HEAD', '--no-renames', '--unified=0')
  return [...history, { where: 'working tree', diff: pending }]
}
