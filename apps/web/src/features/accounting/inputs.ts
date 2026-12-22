// The forms of the accountant as request bodies: the same code checks them in the browser and in
// the Server Action.
import { BODY_LIMIT_BYTES, ROUTES } from '@kvartplata/contracts'
import { text, validate, type FieldErrors } from '../../lib/form.ts'
import { parseScaled } from '../../lib/numbers.ts'

/** Rows of the split form; a row left empty is not sent. */
export const PART_ROWS = 4

export type Checked<Body> = { ok: true; body: Body } | { ok: false; fields: FieldErrors }

export const partField = (row: number, name: 'accountId' | 'amount'): string =>
  `parts.${String(row)}.${name}`

/** Errors come with the index in the body; the form has to show them in its own row. */
function inRows(fields: FieldErrors, rows: readonly { row: number }[]): FieldErrors {
  return Object.fromEntries(
    Object.entries(fields).map(([path, code]) => {
      // No row was filled: the first one asks for the account.
      if (path === 'parts') return [partField(0, 'accountId'), 'invalid_value']
      const match = /^parts\.(\d+)\.(accountId|amount)$/.exec(path)
      const row = match && rows[Number(match[1])]?.row
      if (!match || typeof row !== 'number') return [path, code]
      const name = match[2] === 'accountId' ? 'accountId' : 'amount'
      return [partField(row, name), name === 'accountId' ? 'invalid_value' : code]
    }),
  )
}

export function allocationInput(data: FormData) {
  const rows = Array.from({ length: PART_ROWS }, (_, row) => ({
    row,
    accountId: text(data, partField(row, 'accountId')),
    amount: text(data, partField(row, 'amount')).trim(),
  })).filter((part) => part.accountId !== '' || part.amount !== '')

  const checked = validate(ROUTES.allocatePayment.body, {
    parts: rows.map(({ accountId, amount }) => ({ accountId, amount: parseScaled(amount, 2) })),
    idempotencyKey: text(data, 'idempotencyKey'),
  })
  if (!checked.ok) return { ok: false as const, fields: inRows(checked.fields, rows) }

  const repeated = rows.filter((part, index) =>
    rows.slice(0, index).some((earlier) => earlier.accountId === part.accountId),
  )
  if (repeated.length > 0) {
    const fields = Object.fromEntries(
      repeated.map(({ row }) => [partField(row, 'accountId'), 'duplicate-account']),
    )
    return { ok: false as const, fields }
  }
  // The rest the form was shown with: a repeat of an accepted form still agrees with it.
  const total = checked.data.parts.reduce((sum, part) => sum + part.amount, 0)
  if (String(total) !== text(data, 'rest')) {
    return { ok: false as const, fields: { [partField(rows[0]?.row ?? 0, 'amount')]: 'sum-mismatch' } }
  }
  return { ok: true as const, body: checked.data }
}

export function reversalInput(data: FormData): Checked<{ reason: string }> {
  const checked = validate(ROUTES.reverseAllocation.body, { reason: text(data, 'reason') })
  return checked.ok ? { ok: true, body: checked.data } : checked
}

const refused = (code: string) => ({ ok: false as const, fields: { content: code } })

/** What can be said about the chosen file without reading it. */
export function statementFile(
  data: FormData,
): { ok: true; file: File } | { ok: false; fields: FieldErrors } {
  const file = data.get('content')
  // A form sent with nothing chosen carries an empty file without a name.
  if (!(file instanceof File) || (file.name === '' && file.size === 0)) {
    return refused('file-required')
  }
  if (file.size === 0) return refused('file-empty')
  if (file.size > BODY_LIMIT_BYTES) return refused('file-too-large')
  return { ok: true, file }
}

export async function statementInput(data: FormData): Promise<Checked<{ content: string }>> {
  const chosen = statementFile(data)
  if (!chosen.ok) return chosen
  let content: string
  try {
    // Strictly UTF-8: another encoding is refused, not turned into replacement characters.
    content = new TextDecoder('utf-8', { fatal: true }).decode(await chosen.file.arrayBuffer())
  } catch (error) {
    if (error instanceof TypeError) return refused('encoding')
    throw error
  }
  if (content === '') return refused('file-empty')
  const checked = validate(ROUTES.uploadStatement.body, { content })
  // Only a NUL character is left to refuse, a sign of UTF-16 or of a file that is not text.
  if (!checked.ok) return refused('encoding')
  // The API limits the encoded body, which is longer than the file.
  if (new TextEncoder().encode(JSON.stringify(checked.data)).length > BODY_LIMIT_BYTES) {
    return refused('file-too-large')
  }
  return { ok: true, body: checked.data }
}

/** `?page=` of the journal: absent is the first page, anything but a whole number is `null`. */
export function journalPage(value: string | string[] | undefined): number | null {
  if (value === undefined) return 1
  return typeof value === 'string' && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : null
}
