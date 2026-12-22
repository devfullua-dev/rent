/** Rules of billing that depend on the date and came after the first engine. */
export interface BillingRules {
  /** Hundredths of m²; maintenance of a smaller apartment is billed as of this area. */
  minMaintenanceArea: number
  individualHeat: boolean
}
