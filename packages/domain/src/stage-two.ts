import { individualHeat, type HeatShortfall, type IndividualHeat } from './heat-individual.ts'
import { maintenanceWithMinimum } from './min-area.ts'
import { cappedPenalty } from './penalty-cap.ts'
import type { Calculators } from './period.ts'

/**
 * The calculations since the rules of 01.10.2027. What applies on a day is decided by the dated
 * rules, so for earlier days they give what `STAGE_ONE` gives.
 */
export function stageTwo(data: IndividualHeat): {
  calculators: Calculators
  shortfalls: () => HeatShortfall[]
} {
  const { heat, shortfalls } = individualHeat(data)
  return {
    calculators: {
      apartment: maintenanceWithMinimum(data.billingRules),
      heat,
      penalty: cappedPenalty,
    },
    shortfalls,
  }
}
