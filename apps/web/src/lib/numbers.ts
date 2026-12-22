/**
 * Strict text ↔ whole number of 10^-scale units: kopiykas and hundredths of m² have scale 2,
 * volumes scale 3. No floating point. Text that is not such a number is returned unchanged, so the
 * schema of the form rejects it; an empty field is `undefined`.
 */
export function parseScaled(text: string, scale: number): number | string | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const match = /^(\d{1,12})(?:[.,](\d+))?$/.exec(trimmed)
  const fraction = match?.[2] ?? ''
  if (!match || fraction.length > scale) return trimmed
  const value = Number(`${match[1] ?? ''}${fraction.padEnd(scale, '0')}`)
  return Number.isSafeInteger(value) ? value : trimmed
}

/** The exact decimal text of a whole number of 10^-scale units. */
export function scaledText(value: number, scale: number): `${number}` {
  const sign = value < 0 ? '-' : ''
  const digits = String(Math.abs(value)).padStart(scale + 1, '0')
  const whole = digits.slice(0, digits.length - scale)
  const fraction = scale > 0 ? `.${digits.slice(-scale)}` : ''
  return `${sign}${whole}${fraction}` as `${number}`
}
