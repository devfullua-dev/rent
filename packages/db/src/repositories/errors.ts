import type { StatementError } from '@kvartplata/domain'

/** An expected refusal; the API turns the code into the matching problem. */
export class RepositoryError extends Error {
  override name = 'RepositoryError'
  readonly code: 'not-found' | 'conflict' | 'invalid' | 'forbidden'
  /** What blocks a close, or which statement lines are wrong. */
  readonly details: readonly string[]
  readonly lines: readonly StatementError[]

  constructor(
    code: RepositoryError['code'],
    message: string,
    details: readonly string[] = [],
    lines: readonly StatementError[] = [],
  ) {
    super(message)
    this.code = code
    this.details = details
    this.lines = lines
  }
}

export function found<T>(row: T | undefined, what: string): T {
  if (row === undefined) throw new RepositoryError('not-found', `${what} does not exist`)
  return row
}
