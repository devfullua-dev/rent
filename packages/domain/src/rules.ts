import type { LocalDate, Month } from '@kvartplata/contracts'
import { daysOf } from './calendar.ts'
import { DomainError } from './errors.ts'

/** The newest rule set this code knows how to apply. */
export const ENGINE_VERSION = 1

/** Any rule that depends on the date is data of this shape. */
export interface Dated<T> {
  validFrom: LocalDate
  /** The lowest engine version able to apply this rule. */
  requiredEngine: number
  value: T
}

export function ruleAt<R extends Dated<unknown>>(
  rules: readonly R[],
  date: LocalDate,
  name: string,
): R {
  let found: R | undefined
  for (const rule of rules) {
    if (rule.validFrom <= date && (!found || rule.validFrom > found.validFrom)) found = rule
  }
  if (!found) throw new DomainError('rule-missing', `${name} on ${date}`)
  if (found.requiredEngine > ENGINE_VERSION) {
    throw new DomainError('engine-outdated', `${name} on ${date} needs ${String(found.requiredEngine)}`)
  }
  return found
}

export function valueAt<T>(rules: readonly Dated<T>[], date: LocalDate, name: string): T {
  return ruleAt(rules, date, name).value
}

/** The engine version needed to calculate `month` with all of these rule tables. */
export function requiredEngine(
  tables: readonly (readonly Dated<unknown>[])[],
  month: Month,
): number {
  let required = 1
  for (const table of tables) {
    for (const date of daysOf(month)) {
      let found: Dated<unknown> | undefined
      for (const rule of table) {
        if (rule.validFrom <= date && (!found || rule.validFrom > found.validFrom)) found = rule
      }
      if (found) required = Math.max(required, found.requiredEngine)
    }
  }
  return required
}
