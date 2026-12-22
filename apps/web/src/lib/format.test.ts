import { describe, expect, it } from 'vitest'
import { formatter } from './format.ts'

const plain = (text: string) => text.replaceAll(/\s/g, ' ')

describe('formatting by language', () => {
  it('shows money from whole kopiykas', () => {
    expect(plain(formatter('uk').money(123456705))).toBe('1 234 567,05 ₴')
    expect(plain(formatter('en').money(-5))).toContain('0.05')
  })

  it('keeps a local date on its day and a moment in Kyiv time', () => {
    expect(formatter('en').date('2026-12-31')).toContain('31')
    expect(formatter('en').instant('2026-12-31T22:30:00.000Z')).toContain('00:30')
    expect(formatter('en').month('2027-01')).toBe('January 2027')
  })
})
