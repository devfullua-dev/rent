import { z } from 'zod'

export const localeSchema = z.enum(['uk', 'en'])
export type Locale = z.infer<typeof localeSchema>

export const roleSchema = z.enum(['owner', 'manager', 'accountant'])
export type Role = z.infer<typeof roleSchema>

export const userSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  role: roleSchema,
  locale: localeSchema,
})
export type User = z.infer<typeof userSchema>

export const userListSchema = z.object({ users: z.array(userSchema) })
export const signInSchema = z.object({ userId: z.uuid() })
