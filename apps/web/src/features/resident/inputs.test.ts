import { describe, expect, it } from 'vitest'
import { READING_FIELDS, readingInput, signInInput } from './inputs.ts'

const form = (entries: Record<string, string>): FormData => {
  const data = new FormData()
  for (const [name, value] of Object.entries(entries)) data.set(name, value)
  return data
}

const valueOf = (text: string) =>
  readingInput(form({ [READING_FIELDS.value]: text })).readings[0]?.value

describe('reading input', () => {
  it('turns cubic metres into thousandths', () => {
    expect(valueOf('12')).toBe(12_000)
    expect(valueOf(' 12,5 ')).toBe(12_500)
    expect(valueOf('0.001')).toBe(1)
    expect(valueOf('0')).toBe(0)
  })

  it('leaves an empty value missing, never zero', () => {
    expect(valueOf('')).toBeUndefined()
    expect(valueOf('   ')).toBeUndefined()
    expect(readingInput(form({})).readings[0]?.value).toBeUndefined()
  })

  it('keeps what is not such a number as text, so the schema refuses it', () => {
    for (const text of ['1.2345', '-1', '1e3', '1 000', 'abc', '1,']) {
      expect(valueOf(text)).toBe(text)
    }
  })

  it('takes the meter and the key from the fields of the body', () => {
    const data = form({ [READING_FIELDS.meterId]: 'm', [READING_FIELDS.idempotencyKey]: 'k' })
    expect(readingInput(data).readings[0]).toMatchObject({ meterId: 'm', idempotencyKey: 'k' })
  })
})

describe('sign-in input', () => {
  it('is empty when no user is chosen', () => {
    expect(signInInput(form({}))).toEqual({ userId: '' })
    expect(signInInput(form({ userId: 'u' }))).toEqual({ userId: 'u' })
  })
})
