import { z } from 'zod'
import { signInSchema, userListSchema, userSchema } from './auth.ts'
import type { ErrorCode } from './errors.ts'

export interface RouteContract {
  method: 'get' | 'post' | 'delete'
  path: string
  summary: string
  body?: z.ZodType
  response: { status: 200 | 201 | 204; schema?: z.ZodType }
  errors: readonly ErrorCode[]
}

export const healthSchema = z.object({ status: z.literal('ok') })

export const ROUTES = {
  health: {
    method: 'get',
    path: '/health',
    summary: 'Liveness probe',
    response: { status: 200, schema: healthSchema },
    errors: ['internal'],
  },
  listUsers: {
    method: 'get',
    path: '/auth/users',
    summary: 'Seed users available for sign-in',
    response: { status: 200, schema: userListSchema },
    errors: ['internal'],
  },
  signIn: {
    method: 'post',
    path: '/auth/session',
    summary: 'Start a session for a seed user',
    body: signInSchema,
    response: { status: 201, schema: userSchema },
    errors: ['validation-failed', 'not-found', 'internal'],
  },
  signOut: {
    method: 'delete',
    path: '/auth/session',
    summary: 'End the current session',
    response: { status: 204 },
    errors: ['unauthenticated', 'internal'],
  },
  currentUser: {
    method: 'get',
    path: '/auth/me',
    summary: 'User of the current session',
    response: { status: 200, schema: userSchema },
    errors: ['unauthenticated', 'internal'],
  },
} as const satisfies Record<string, RouteContract>
