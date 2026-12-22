import { ERROR_CATALOG, problemType, type ErrorCode, type Problem } from '@kvartplata/contracts'
import { currentRequestId, RepositoryError } from '@kvartplata/db'
import { DomainError, type DomainErrorCode } from '@kvartplata/domain'

type Extra = Pick<Problem, 'fields' | 'blockers' | 'lines'>

/** An expected refusal of a request. */
export class ApiProblem extends Error {
  override name = 'ApiProblem'
  readonly code: ErrorCode
  readonly extra: Extra

  constructor(code: ErrorCode, extra: Extra = {}) {
    super(code)
    this.code = code
    this.extra = extra
  }
}

export function problemBody({ code, extra }: ApiProblem): Problem {
  const { status, title } = ERROR_CATALOG[code]
  return { type: problemType(code), title, status, requestId: currentRequestId(), ...extra }
}

const DOMAIN: Record<DomainErrorCode, ErrorCode> = {
  'invalid-input': 'validation-failed',
  'rule-missing': 'conflict',
  'engine-outdated': 'conflict',
  'window-closed': 'window-closed',
  'reading-below-previous': 'reading-below-previous',
  'no-history': 'conflict',
  'allocation-mismatch': 'conflict',
}

function fromRepository(error: RepositoryError): ApiProblem {
  if (error.code === 'not-found') return new ApiProblem('not-found')
  if (error.code === 'forbidden') return new ApiProblem('forbidden')
  if (error.code === 'conflict') {
    return error.details.length > 0
      ? new ApiProblem('period-not-ready', { blockers: [...error.details] })
      : new ApiProblem('conflict')
  }
  return error.lines.length > 0
    ? new ApiProblem('statement-invalid', { lines: [...error.lines] })
    : new ApiProblem('validation-failed')
}

/** A constraint of the database refused a write, typically a concurrent one. */
function isConstraint(error: unknown): boolean {
  const { code, cause } = (error ?? {}) as { code?: unknown; cause?: { code?: unknown } }
  const state = code ?? cause?.code
  return typeof state === 'string' && /^23[0-9A-Z]{3}$/.test(state)
}

/** `null` for an unexpected error: the caller logs it and answers `internal`. */
export function toProblem(error: unknown): ApiProblem | null {
  if (error instanceof ApiProblem) return error
  if (error instanceof RepositoryError) return fromRepository(error)
  if (error instanceof DomainError) return new ApiProblem(DOMAIN[error.code])
  if (isConstraint(error)) return new ApiProblem('conflict')
  // Errors of the framework and of the body parser carry an HTTP status.
  const { status, statusCode, getStatus } = (error ?? {}) as {
    status?: unknown
    statusCode?: unknown
    getStatus?: () => number
  }
  const http = typeof getStatus === 'function' ? getStatus.call(error) : (status ?? statusCode)
  if (http === 404) return new ApiProblem('not-found')
  if (http === 413) return new ApiProblem('payload-too-large')
  if (http === 400 || http === 415) return new ApiProblem('validation-failed')
  return null
}
