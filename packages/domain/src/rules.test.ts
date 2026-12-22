import { describe, expect, it } from 'vitest'
import { ENGINE_VERSION, requiredEngine, ruleAt, valueAt, type Dated } from './rules.ts'

const rules: Dated<number>[] = [
  { validFrom: '2027-03-10', requiredEngine: 1, value: 2 },
  { validFrom: '2027-01-01', requiredEngine: 1, value: 1 },
  { validFrom: '2027-10-01', requiredEngine: 3, value: 3 },
]

describe('dated rules', () => {
  it.each([
    ['2027-01-01', 1],
    ['2027-03-09', 1],
    ['2027-03-10', 2],
    ['2027-09-30', 2],
  ] as const)('applies on %s the value %s', (date, value) => {
    expect(valueAt(rules, date, 'x')).toBe(value)
    expect(ruleAt(rules, date, 'x').value).toBe(value)
  })

  it('never invents a default', () => {
    expect(() => valueAt(rules, '2026-12-31', 'tariff')).toThrow('rule-missing: tariff')
  })

  it('refuses a rule newer than the engine', () => {
    expect(ENGINE_VERSION).toBe(2)
    expect(() => valueAt(rules, '2027-10-01', 'x')).toThrow('engine-outdated')
  })

  it('tells which engine a month needs', () => {
    expect(requiredEngine([rules], '2027-09')).toBe(1)
    expect(requiredEngine([rules], '2027-10')).toBe(3)
    expect(requiredEngine([rules], '2026-01')).toBe(1)
    const late: Dated<number>[] = [{ validFrom: '2027-09-30', requiredEngine: 3, value: 0 }]
    expect(requiredEngine([[], late], '2027-09')).toBe(3)
    // A newer rule replaces an older one that needed more.
    const replaced: Dated<number>[] = [
      { validFrom: '2027-01-01', requiredEngine: 5, value: 0 },
      { validFrom: '2027-02-01', requiredEngine: 1, value: 0 },
    ]
    expect(requiredEngine([replaced], '2027-03')).toBe(1)
  })
})
