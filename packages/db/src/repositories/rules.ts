import type {
  BillingRules,
  CappedPenaltyRules,
  Dated,
  ReadingRules,
  Season,
  Service,
  Tariffs,
} from '@kvartplata/domain'
import { asc } from 'drizzle-orm'
import type { Db, Tx } from '../client.ts'
import { billingRules, heatingSeasons, penaltyRules, readingRules, tariffs } from '../schema/index.ts'

export interface Rules {
  tariffs: Tariffs
  readingRules: (Dated<ReadingRules> & { reminderHour: number })[]
  penaltyRules: Dated<CappedPenaltyRules>[]
  billingRules: Dated<BillingRules>[]
  seasons: Season[]
}

/** The rules as the domain takes them: data with the date from which each applies. */
export async function loadRules(db: Db | Tx): Promise<Rules> {
  const prices = await db.select().from(tariffs).orderBy(asc(tariffs.service), asc(tariffs.validFrom))
  const reading = await db.select().from(readingRules).orderBy(asc(readingRules.validFrom))
  const penalty = await db.select().from(penaltyRules).orderBy(asc(penaltyRules.validFrom))
  const billing = await db.select().from(billingRules).orderBy(asc(billingRules.validFrom))
  const seasons = await db.select().from(heatingSeasons).orderBy(asc(heatingSeasons.startsOn))
  const of = (service: Service): Dated<number>[] =>
    prices
      .filter((row) => row.service === service)
      .map(({ validFrom, requiredEngine, price }) => ({ validFrom, requiredEngine, value: price }))
  return {
    tariffs: {
      maintenance: of('maintenance'),
      water_cold: of('water_cold'),
      water_hot: of('water_hot'),
      waste: of('waste'),
      heat: of('heat'),
    },
    readingRules: reading.map(({ validFrom, requiredEngine, reminderHour, ...value }) => ({
      validFrom,
      requiredEngine,
      reminderHour,
      value,
    })),
    penaltyRules: penalty.map(({ validFrom, requiredEngine, ...value }) => ({
      validFrom,
      requiredEngine,
      value,
    })),
    billingRules: billing.map(({ validFrom, requiredEngine, ...value }) => ({
      validFrom,
      requiredEngine,
      value,
    })),
    seasons,
  }
}
