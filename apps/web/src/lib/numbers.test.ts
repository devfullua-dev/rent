import { describe, expect, it } from 'vitest'
import { parseScaled, scaledText } from './numbers.ts'

describe('scaled numbers', () => {
  it('parses exactly what it can print back', () => {
    for (const value of [0, 5, 100, 1234567, 999999999999]) {
      expect(parseScaled(scaledText(value, 3), 3)).toBe(value)
    }
    expect(parseScaled(' 12,5 ', 2)).toBe(1250)
    expect(scaledText(-5, 2)).toBe('-0.05')
    expect(scaledText(7, 0)).toBe('7')
  })

  it('never invents a value', () => {
    expect(parseScaled('  ', 3)).toBeUndefined()
    for (const text of ['1.2345', '-1', '1e3', '1.', 'abc', '1 000', '0x10']) {
      expect(parseScaled(text, 3)).toBe(text)
    }
  })
})
