import { describe, expect, it } from 'vitest'
import { mutationScore } from './score.ts'

const report = (...statuses: string[]) => ({
  files: { a: { mutants: statuses.map((status) => ({ status })) } },
})

describe('mutationScore', () => {
  it('leaves timeouts out', () => {
    expect(mutationScore(report('Killed', 'Survived', 'Timeout', 'Timeout'))).toBe(50)
    expect(mutationScore(report('Killed', 'NoCoverage'))).toBe(50)
  })

  it('refuses a report without scored mutants', () => {
    expect(() => mutationScore(report('Timeout'))).toThrow()
  })
})
