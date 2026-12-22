/** Both dictionaries must have the same keys and no empty strings. */
export function checkMessages(uk: Record<string, unknown>, en: Record<string, unknown>): string[] {
  const problems: string[] = []
  const pairs = [
    ['uk.json', uk, 'en.json', en],
    ['en.json', en, 'uk.json', uk],
  ] as const
  for (const [name, dictionary, otherName, other] of pairs) {
    for (const [key, value] of Object.entries(dictionary)) {
      if (!Object.hasOwn(other, key)) problems.push(`${otherName}: missing key ${key}`)
      if (typeof value !== 'string' || value.trim() === '') {
        problems.push(`${name}: ${key} must be a non-empty string`)
      }
    }
  }
  return problems
}
