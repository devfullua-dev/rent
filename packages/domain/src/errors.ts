/** A broken rule of the domain: the caller gets a code, never a silent default. */
export class DomainError extends Error {
  override name = 'DomainError'
  readonly code: DomainErrorCode

  constructor(code: DomainErrorCode, detail = '') {
    super(detail === '' ? code : `${code}: ${detail}`)
    this.code = code
  }
}

export type DomainErrorCode =
  | 'invalid-input'
  | 'rule-missing'
  | 'engine-outdated'
  | 'window-closed'
  | 'reading-below-previous'
  | 'no-history'
  | 'allocation-mismatch'
