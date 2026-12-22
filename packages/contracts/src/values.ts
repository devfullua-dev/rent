import { z } from 'zod'

/** PostgreSQL `integer`; a larger value would fail in the database instead of in validation. */
export const MAX_INT = 2_147_483_647

export const idSchema = z.uuid()
/** Chosen by the client once per form; repeating a request with it changes nothing. */
export const keySchema = z.uuid()
/** Thousandths of m³ or of Gcal. */
export const volumeSchema = z.int().min(0).max(MAX_INT)
export const instantSchema = z.iso.datetime()

/** A trimmed, non-empty line of text; PostgreSQL cannot store the NUL character. */
export const textSchema = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\u0000'))
