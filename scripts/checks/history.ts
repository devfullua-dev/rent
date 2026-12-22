import type { Commit } from '../lib/git.ts'

const SUBJECT = /^(feat|fix|docs|test|refactor|build|chore|perf|ci)(\([a-z0-9-]+\))?!?: \S.*$/

/** Conventional Commits and a single author over the whole history. */
export function checkHistory(commits: Commit[]): string[] {
  const problems: string[] = []
  const authors = new Set(commits.map((commit) => commit.author))
  if (authors.size > 1) problems.push(`more than one author: ${[...authors].join(', ')}`)
  for (const { hash, message } of commits) {
    const [subject = ''] = message.split('\n')
    if (!SUBJECT.test(subject)) problems.push(`${hash}: not a Conventional Commits subject`)
    if (/^co-authored-by:/im.test(message)) problems.push(`${hash}: second author in a trailer`)
  }
  return problems
}
