import { ROUTES, type RouteContract, type RouteName } from '@kvartplata/contracts'
import type { Logger } from '@kvartplata/db'
import {
  Inject,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { map, type Observable } from 'rxjs'
import { ROUTE } from './endpoint.ts'
import { ApiProblem } from './problem.ts'
import { LOGGER } from './tokens.ts'

/** No answer leaves without passing its own contract; unknown fields are dropped. */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  private readonly reflector: Reflector
  private readonly logger: Logger

  constructor(@Inject(Reflector) reflector: Reflector, @Inject(LOGGER) logger: Logger) {
    this.reflector = reflector
    this.logger = logger
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const name = this.reflector.get<RouteName>(ROUTE, context.getHandler())
    const { response }: RouteContract = ROUTES[name]
    return next.handle().pipe(
      map((body: unknown) => {
        if (!response.schema) return undefined
        const checked = response.schema.safeParse(body)
        if (checked.success) return checked.data
        this.logger.error(
          {
            route: name,
            problems: checked.error.issues.map(({ path, code }) => `${path.join('.')}: ${code}`),
          },
          'response breaks its contract',
        )
        throw new ApiProblem('internal')
      }),
    )
  }
}
