import { z } from 'zod'

/** Money is a whole number of kopiykas; z.int() also rejects unsafe integers. */
export const kopiykasSchema = z.int()
export type Kopiykas = z.infer<typeof kopiykasSchema>
