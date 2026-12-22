import { isMessageKey, type Translate } from './i18n.ts'

/** A code from the API in words; one that a newer version added is shown as it is. */
export function named(t: Translate, prefix: string, code: string): string {
  const key = `${prefix}.${code}`
  return isMessageKey(key) ? t(key) : code
}
