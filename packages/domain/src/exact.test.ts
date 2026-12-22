import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { big, roundHalfUp, splitExactly, toInteger } from './exact.ts'

const shares = (...weights: number[]) =>
  weights.map((weight, index) => ({ key: `k${String(index)}`, weight: BigInt(weight) }))
const parts = (total: number, ...weights: number[]) => [
  ...splitExactly(total, shares(...weights)).values(),
]

describe('roundHalfUp', () => {
  it.each([
    [0n, 3n, 0],
    [1n, 3n, 0],
    [1n, 2n, 1],
    [2n, 3n, 1],
    [5n, 2n, 3],
    [-1n, 2n, -1],
    [-1n, 3n, 0],
    [-5n, 2n, -3],
    [7n, 1n, 7],
  ])('rounds %s / %s to %s', (numerator, denominator, expected) => {
    expect(roundHalfUp(numerator, denominator)).toBe(expected)
  })

  it('refuses a denominator that is not positive', () => {
    expect(() => roundHalfUp(1n, 0n)).toThrow('denominator')
    expect(() => roundHalfUp(1n, -1n)).toThrow('denominator')
  })

  it('refuses values that are not exact integers', () => {
    expect(() => big(1.5)).toThrow('not an integer')
    expect(() => big(Number.MAX_SAFE_INTEGER + 1)).toThrow('not an integer')
    expect(() => toInteger(BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toThrow('too large')
    expect(toInteger(-5n)).toBe(-5)
  })
})

describe('splitExactly', () => {
  it('gives the spare kopiykas to the largest remainders, then to the first', () => {
    expect(parts(100, 1, 1, 1)).toEqual([34, 33, 33])
    expect(parts(101, 1, 1, 1)).toEqual([34, 34, 33])
    // 10 by 1:2:3 is 1.67, 3.33, 5
    expect(parts(10, 1, 2, 3)).toEqual([2, 3, 5])
    expect(parts(11, 3, 2, 1)).toEqual([5, 4, 2])
    expect(parts(1, 1, 2)).toEqual([0, 1])
    expect(parts(1, 2, 1)).toEqual([1, 0])
  })

  it('splits negative totals the same way', () => {
    expect(parts(-100, 1, 1, 1)).toEqual([-33, -33, -34])
    expect(parts(-9, 1, 2)).toEqual([-3, -6])
  })

  it('handles zero weights and empty sets', () => {
    expect(parts(10, 0, 5)).toEqual([0, 10])
    expect(parts(0, 0, 0)).toEqual([0, 0])
    expect([...splitExactly(0, [])]).toEqual([])
    expect(() => parts(1, 0, 0)).toThrow('nothing to split')
    expect(() => parts(1, -1, 2)).toThrow('negative weight')
    expect(() => splitExactly(1, [...shares(1), ...shares(1)])).toThrow('duplicate key')
  })

  it('always adds up to the total and stays within a kopiyka of the exact part', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: -10_000_000, max: 10_000_000 }),
        fc.array(fc.integer({ min: 0, max: 100_000 }), { minLength: 1, maxLength: 100 }),
        (total, weights) => {
          const sum = weights.reduce((a, b) => a + b, 0)
          fc.pre(sum > 0)
          const result = parts(total, ...weights)
          expect(result.reduce((a, b) => a + b, 0)).toBe(total)
          result.forEach((part, index) => {
            expect(Math.abs(part - (total * (weights[index] ?? 0)) / sum)).toBeLessThan(1)
          })
        },
      ),
    )
  })
})
