import { BODY_LIMIT_BYTES } from '@kvartplata/contracts'
import { describe, expect, it } from 'vitest'
import { allocationInput, journalPage, reversalInput, statementInput } from './inputs.ts'

const KEY = '3f2b7c1e-8a4d-4c6b-9e1f-0a2b3c4d5e6f'
const FIRST = '11111111-1111-4111-8111-111111111111'
const SECOND = '22222222-2222-4222-8222-222222222222'

function form(fields: Record<string, string>): FormData {
  const data = new FormData()
  for (const [name, value] of Object.entries(fields)) data.set(name, value)
  return data
}

const split = (fields: Record<string, string>) =>
  allocationInput(form({ idempotencyKey: KEY, rest: '15050', ...fields }))

describe('allocation form', () => {
  it('sends the filled rows in kopiykas and skips the empty ones', () => {
    const checked = split({
      'parts.0.accountId': '',
      'parts.0.amount': ' ',
      'parts.1.accountId': FIRST,
      'parts.1.amount': '100,50',
      'parts.3.accountId': SECOND,
      'parts.3.amount': '50',
    })
    expect(checked).toEqual({
      ok: true,
      body: {
        parts: [
          { accountId: FIRST, amount: 10_050 },
          { accountId: SECOND, amount: 5000 },
        ],
        idempotencyKey: KEY,
      },
    })
  })

  it('puts an error on the row it was typed in', () => {
    expect(split({ 'parts.2.accountId': FIRST, 'parts.2.amount': '1.505' })).toEqual({
      ok: false,
      fields: { 'parts.2.amount': 'invalid_type' },
    })
    expect(split({ 'parts.1.amount': '150.50' })).toEqual({
      ok: false,
      fields: { 'parts.1.accountId': 'invalid_value' },
    })
  })

  it('refuses an empty form, one account twice and a wrong sum', () => {
    expect(split({})).toEqual({ ok: false, fields: { 'parts.0.accountId': 'invalid_value' } })
    expect(
      split({
        'parts.0.accountId': FIRST,
        'parts.0.amount': '100.50',
        'parts.1.accountId': FIRST,
        'parts.1.amount': '50',
      }),
    ).toEqual({ ok: false, fields: { 'parts.1.accountId': 'duplicate-account' } })
    expect(split({ 'parts.0.accountId': FIRST, 'parts.0.amount': '150' })).toEqual({
      ok: false,
      fields: { 'parts.0.amount': 'sum-mismatch' },
    })
  })
})

describe('reversal form', () => {
  it('requires a reason', () => {
    expect(reversalInput(form({ reason: '  ' }))).toEqual({
      ok: false,
      fields: { reason: 'too_small' },
    })
    expect(reversalInput(form({ reason: ' wrong flat ' }))).toEqual({
      ok: true,
      body: { reason: 'wrong flat' },
    })
  })
})

describe('statement form', () => {
  const upload = (bytes: BlobPart, name = 'statement.csv') => {
    const data = new FormData()
    data.set('content', new File([bytes], name))
    return statementInput(data)
  }
  const refused = (code: string) => ({ ok: false, fields: { content: code } })

  it('reads UTF-8 text', async () => {
    const text = 'date;amount;reference;purpose\nЛС 0001'
    await expect(upload(text)).resolves.toEqual({ ok: true, body: { content: text } })
  })

  it('refuses a missing, empty, oversized or not UTF-8 file', async () => {
    await expect(statementInput(new FormData())).resolves.toEqual(refused('file-required'))
    await expect(upload('', '')).resolves.toEqual(refused('file-required'))
    await expect(upload('')).resolves.toEqual(refused('file-empty'))
    await expect(upload('\uFEFF')).resolves.toEqual(refused('file-empty'))
    await expect(upload(new Uint8Array([0xcb, 0xd1]))).resolves.toEqual(refused('encoding'))
    await expect(upload('a\u0000b')).resolves.toEqual(refused('encoding'))
    await expect(upload('a'.repeat(BODY_LIMIT_BYTES + 1))).resolves.toEqual(
      refused('file-too-large'),
    )
    // Within the limit as a file, above it once encoded.
    await expect(upload('\n'.repeat(BODY_LIMIT_BYTES / 2 + 1))).resolves.toEqual(
      refused('file-too-large'),
    )
  })
})

describe('journal page', () => {
  it('accepts a whole positive number only', () => {
    expect(journalPage(undefined)).toBe(1)
    expect(journalPage('12')).toBe(12)
    for (const value of ['', '0', '-1', '1.5', '01', 'x', ['1', '2']]) {
      expect(journalPage(value)).toBeNull()
    }
  })
})
