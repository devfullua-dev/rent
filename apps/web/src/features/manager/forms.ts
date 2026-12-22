/** One definition per form: what is checked and how it is read from the page. */
import {
  apartmentParamsSchema,
  installHeatMeterSchema,
  changeOwnerSchema,
  correctFactsSchema,
  correctHeatSchema,
  correctReadingSchema,
  meterParamsSchema,
  moveOwnershipSchema,
  readingDecisionSchema,
  readingParamsSchema,
  replaceMeterSchema,
  saveHeatSchema,
} from '@kvartplata/contracts'
import type { z } from 'zod'
import { validate, type FieldErrors } from '../../lib/form.ts'
import * as inputs from './inputs.ts'

export interface Form {
  /** The path parameters that the page chooses, together with the body. */
  schema: z.ZodType
  input: (data: FormData) => unknown
}

export const FORMS = {
  decision: {
    schema: readingParamsSchema.extend(readingDecisionSchema.shape),
    input: inputs.decisionInput,
  },
  replaceMeter: {
    schema: meterParamsSchema.extend(replaceMeterSchema.shape),
    input: inputs.replaceMeterInput,
  },
  installHeatMeter: {
    schema: apartmentParamsSchema.extend(installHeatMeterSchema.shape),
    input: inputs.installHeatMeterInput,
  },
  saveHeat: { schema: saveHeatSchema, input: inputs.saveHeatInput },
  correctReading: { schema: correctReadingSchema, input: inputs.correctReadingInput },
  correctFacts: { schema: correctFactsSchema, input: inputs.correctFactsInput },
  changeOwner: { schema: changeOwnerSchema, input: inputs.changeOwnerInput },
  moveOwnership: { schema: moveOwnershipSchema, input: inputs.moveOwnershipInput },
  correctHeat: { schema: correctHeatSchema, input: inputs.correctHeatInput },
} satisfies Record<string, Form>

export function errorsOf(form: Form, data: FormData): FieldErrors | null {
  const result = validate(form.schema, form.input(data))
  return result.ok ? null : result.fields
}
