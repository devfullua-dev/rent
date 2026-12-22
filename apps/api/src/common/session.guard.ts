import { ROUTES, type RouteName } from '@kvartplata/contracts'
import { sessionUser, type Clock, type Database } from '@kvartplata/db'
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { ROUTE, type SignedRequest } from './endpoint.ts'
import { ApiProblem } from './problem.ts'
import { sessionTokenOf } from './session-cookie.ts'
import { CLOCK, DATABASE } from './tokens.ts'

/** Access is decided before the handler runs, so before any side effect. */
@Injectable()
export class SessionGuard implements CanActivate {
  private readonly database: Database
  private readonly clock: Clock
  private readonly reflector: Reflector

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(CLOCK) clock: Clock,
    @Inject(Reflector) reflector: Reflector,
  ) {
    this.database = database
    this.clock = clock
    this.reflector = reflector
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const name = this.reflector.get<RouteName>(ROUTE, context.getHandler())
    const { access } = ROUTES[name]
    if (access === 'public') return true
    const request = context.switchToHttp().getRequest<SignedRequest>()
    const token = sessionTokenOf(request.headers.cookie)
    const row = token && (await sessionUser(this.database.db, token, this.clock.system()))
    if (!token || !row) throw new ApiProblem('unauthenticated')
    if (!(access as readonly string[]).includes(row.role)) throw new ApiProblem('forbidden')
    request.user = row
    request.sessionToken = token
    return true
  }
}
