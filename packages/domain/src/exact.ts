import { DomainError } from './errors.ts'

/** Integer arithmetic for money: no floating point anywhere. */
export function toInteger(value: bigint): number {
  const result = Number(value)
  if (!Number.isSafeInteger(result)) throw new DomainError('invalid-input', 'amount is too large')
  return result
}

export function big(value: number): bigint {
  if (!Number.isSafeInteger(value)) throw new DomainError('invalid-input', `not an integer: ${String(value)}`)
  return BigInt(value)
}

function floorDivide(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator
  return numerator % denominator < 0n ? quotient - 1n : quotient
}

/** numerator / denominator rounded half up (away from zero for negative values). */
export function roundHalfUp(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) throw new DomainError('invalid-input', 'denominator must be positive')
  const magnitude = numerator < 0n ? -numerator : numerator
  const rounded = (magnitude * 2n + denominator) / (denominator * 2n)
  return toInteger(numerator < 0n ? -rounded : rounded)
}

export interface Share {
  key: string
  weight: bigint
}

/**
 * Splits `total` in proportion to the weights so that the parts add up to it exactly.
 * Every part is rounded down; the kopiykas left over go one each to the largest
 * fractional remainders, ties to the earlier share of the list.
 */
export function splitExactly(total: number, shares: readonly Share[]): Map<string, number> {
  const sum = shares.reduce((accumulator, share) => accumulator + share.weight, 0n)
  if (shares.some((share) => share.weight < 0n)) {
    throw new DomainError('allocation-mismatch', 'negative weight')
  }
  if (new Set(shares.map((share) => share.key)).size !== shares.length) {
    throw new DomainError('allocation-mismatch', 'duplicate key')
  }
  if (sum === 0n) {
    if (total !== 0) throw new DomainError('allocation-mismatch', 'nothing to split between')
    return new Map(shares.map((share) => [share.key, 0]))
  }
  const amount = big(total)
  const parts = shares.map((share, order) => {
    const exact = amount * share.weight
    const part = floorDivide(exact, sum)
    return { key: share.key, part, remainder: exact - part * sum, order }
  })
  const left = toInteger(amount - parts.reduce((accumulator, item) => accumulator + item.part, 0n))
  const lucky = new Set(
    [...parts]
      .sort((a, b) =>
        a.remainder === b.remainder ? a.order - b.order : a.remainder > b.remainder ? -1 : 1,
      )
      .slice(0, left)
      .map((item) => item.key),
  )
  return new Map(
    parts.map((item) => [item.key, toInteger(item.part) + (lucky.has(item.key) ? 1 : 0)]),
  )
}
