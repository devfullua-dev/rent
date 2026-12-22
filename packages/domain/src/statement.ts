import { localDateSchema } from '@kvartplata/contracts'
import type { LocalDate } from '@kvartplata/contracts'

export const STATEMENT_HEADER = 'date;amount;reference;purpose'
export const STATEMENT_MAX_ROWS = 5000

export interface StatementRow {
  line: number
  date: LocalDate
  /** Kopiykas, positive. */
  amount: number
  reference: string
  purpose: string
  /** Account number found in the purpose, `null` when a person has to decide. */
  account: string | null
}

export type StatementReason =
  | 'empty-file'
  | 'too-many-rows'
  | 'bad-header'
  | 'bad-quoting'
  | 'bad-field-count'
  | 'bad-date'
  | 'bad-amount'
  | 'bad-reference'
  | 'bad-purpose'
  | 'conflicting-reference'

export interface StatementError {
  line: number
  reason: StatementReason
}

export type ParsedStatement =
  | { ok: true; rows: StatementRow[] }
  | { ok: false; errors: StatementError[] }

/** Splits one `;` separated line; a quoted field may hold `;` and doubled quotes. */
function splitFields(line: string): string[] | null {
  const fields: string[] = []
  const field = /(?:"((?:[^"]|"")*)"|([^";]*))(;|$)/y
  while (field.lastIndex <= line.length) {
    const match = field.exec(line)
    if (!match) return null
    const [, quoted, plain = '', separator] = match
    fields.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'))
    if (separator !== ';') break
  }
  return fields
}

function parseDate(value: string): LocalDate | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value)
  if (!match) return null
  const [, day = '', month = '', year = ''] = match
  const result = localDateSchema.safeParse(`${year}-${month}-${day}`)
  return result.success ? result.data : null
}

function parseAmount(value: string): number | null {
  const match = /^(0|[1-9]\d{0,8})(?:[.,](\d{2}))?$/.exec(value)
  if (!match) return null
  const [, hryvnias = '', kopiykas = '00'] = match
  const amount = Number(hryvnias) * 100 + Number(kopiykas)
  return amount > 0 ? amount : null
}

const ACCOUNT =
  /(?<![\p{L}\p{N}])(?:л\s?[./]?\s?с\.?|о\s?[./]?\s?р\.?|особ(?:овий|\.)?\s?рах(?:унок|\.)?|лиц(?:евой|\.)?\s?сч(?:[её]т|\.)?)\s?(?:№|#|:)?\s?(\d{4})(?!\d)/giu

/** `ЛС 0123`, `лс0123`, `о/р 0123` and alike; two different numbers mean no answer. */
export function accountNumber(purpose: string): string | null {
  const found = new Set(
    [...purpose.normalize('NFC').replaceAll(/\s+/g, ' ').matchAll(ACCOUNT)].map(
      (match) => match[1],
    ),
  )
  const [first, second] = [...found]
  return second === undefined ? (first ?? null) : null
}

type RowResult = { row: StatementRow } | { error: StatementReason }

function parseRow(text: string, line: number): RowResult {
  const fields = splitFields(text)
  if (!fields) return { error: 'bad-quoting' }
  if (fields.length !== 4) return { error: 'bad-field-count' }
  const [rawDate = '', rawAmount = '', reference = '', purpose = ''] = fields
  const date = parseDate(rawDate)
  if (!date) return { error: 'bad-date' }
  const amount = parseAmount(rawAmount)
  if (amount === null) return { error: 'bad-amount' }
  if (!/^[\p{L}\p{N}][\p{L}\p{N}./_-]{0,63}$/u.test(reference)) return { error: 'bad-reference' }
  if (purpose.trim() === '' || purpose.length > 500) return { error: 'bad-purpose' }
  return { row: { line, date, amount, reference, purpose, account: accountNumber(purpose) } }
}

/**
 * Two lines with one reference are one payment when they agree on everything a debt depends on:
 * date, sum and the account named. Other wording of the purpose does not matter.
 */
export const samePayment = (
  a: Pick<StatementRow, 'date' | 'amount' | 'account'>,
  b: Pick<StatementRow, 'date' | 'amount' | 'account'>,
): boolean => a.date === b.date && a.amount === b.amount && a.account === b.account

/**
 * All or nothing: a file with a broken line is rejected with every broken line listed.
 * The same line twice is one payment; one reference with different data is an error.
 */
export function parseStatement(text: string): ParsedStatement {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  while (lines.length > 0 && lines.at(-1) === '') lines.pop()
  const fail = (line: number, reason: StatementReason): ParsedStatement => ({
    ok: false,
    errors: [{ line, reason }],
  })
  if (lines.length === 0) return fail(1, 'empty-file')
  if (lines[0] !== STATEMENT_HEADER) return fail(1, 'bad-header')
  if (lines.length === 1) return fail(1, 'empty-file')
  if (lines.length - 1 > STATEMENT_MAX_ROWS) return fail(1, 'too-many-rows')

  const rows = new Map<string, StatementRow>()
  const errors: StatementError[] = []
  lines.slice(1).forEach((content, index) => {
    const line = index + 2
    const result = parseRow(content, line)
    if ('error' in result) {
      errors.push({ line, reason: result.error })
      return
    }
    const earlier = rows.get(result.row.reference)
    if (!earlier) rows.set(result.row.reference, result.row)
    else if (!samePayment(earlier, result.row)) errors.push({ line, reason: 'conflicting-reference' })
  })
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows: [...rows.values()] }
}
