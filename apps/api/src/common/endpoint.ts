import { ROUTES, type RouteName, type User } from '@kvartplata/contracts'
import {
  applyDecorators,
  createParamDecorator,
  HttpCode,
  RequestMapping,
  RequestMethod,
  SetMetadata,
  type ExecutionContext,
} from '@nestjs/common'

export const ROUTE = 'kvartplata:route'

const METHODS = {
  get: RequestMethod.GET,
  post: RequestMethod.POST,
  put: RequestMethod.PUT,
  delete: RequestMethod.DELETE,
} as const

/** Binds a handler to its contract: path, status, access and the check of its answer. */
export function Endpoint(name: RouteName): MethodDecorator {
  const route = ROUTES[name]
  return applyDecorators(
    RequestMapping({
      path: route.path.replaceAll(/\{(\w+)\}/g, ':$1'),
      method: METHODS[route.method],
    }),
    HttpCode(route.response.status),
    SetMetadata(ROUTE, name),
  )
}

export interface SignedRequest {
  method: string
  headers: Record<string, string | string[] | undefined>
  route?: { path?: string }
  user?: User
  sessionToken?: string
}

/** The user of the session; only on routes that are not public. */
export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext): User => {
  const { user } = context.switchToHttp().getRequest<SignedRequest>()
  if (!user) throw new Error('a public route has no user')
  return user
})

/** The token of the current session, for signing out. */
export const SessionToken = createParamDecorator((_: unknown, context: ExecutionContext): string => {
  const { sessionToken } = context.switchToHttp().getRequest<SignedRequest>()
  if (!sessionToken) throw new Error('a public route has no session')
  return sessionToken
})
