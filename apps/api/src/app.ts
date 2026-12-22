import 'reflect-metadata'
import { BODY_LIMIT_BYTES } from '@kvartplata/contracts'
import { createLogger, type Logger } from '@kvartplata/db'
import { Controller, Module, StandardSchemaValidationPipe, type DynamicModule } from '@nestjs/common'
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AccountController } from './account/account.controller.ts'
import { AuthController } from './auth/auth.controller.ts'
import { TestClockController } from './auth/test-clock.controller.ts'
import { Endpoint } from './common/endpoint.ts'
import { InfrastructureModule } from './common/infrastructure.module.ts'
import { nestLogger } from './common/nest-logger.ts'
import { ProblemFilter } from './common/problem.filter.ts'
import { ApiProblem } from './common/problem.ts'
import { requestContext } from './common/request-context.ts'
import { ResponseInterceptor } from './common/response.interceptor.ts'
import { SessionGuard } from './common/session.guard.ts'
import type { Config } from './config/config.ts'
import { ManagerController } from './manager/manager.controller.ts'
import { NotificationsController } from './notifications/notifications.controller.ts'
import { PaymentsController } from './payments/payments.controller.ts'
import { PeriodsController } from './periods/periods.controller.ts'
import { ReceiptsController } from './periods/receipts.controller.ts'
import { StatementsController } from './statements/statements.controller.ts'

@Controller()
class HealthController {
  @Endpoint('health')
  health(): { status: 'ok' } {
    return { status: 'ok' }
  }
}

@Module({})
class AppModule {
  static register(config: Config, logger: Logger): DynamicModule {
    return {
      module: AppModule,
      imports: [InfrastructureModule.register(config, logger)],
      controllers: [
        HealthController,
        AuthController,
        AccountController,
        ManagerController,
        PeriodsController,
        ReceiptsController,
        StatementsController,
        PaymentsController,
        NotificationsController,
        // The route does not exist unless the test clock is switched on.
        ...(config.CLOCK_OFFSET_ENABLED ? [TestClockController] : []),
      ],
      providers: [
        { provide: APP_GUARD, useClass: SessionGuard },
        { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
        { provide: APP_FILTER, useClass: ProblemFilter },
      ],
    }
  }
}

/** The API ready to listen; `logger` is replaced by tests that read the lines. */
export async function createApp(
  config: Config,
  logger: Logger = createLogger(config.LOG_LEVEL),
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register(config, logger),
    { logger: nestLogger(logger), bodyParser: false, abortOnError: false },
  )
  app.disable('x-powered-by')
  app.use(requestContext(logger))
  app.useBodyParser('json', { limit: BODY_LIMIT_BYTES })
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) =>
        new ApiProblem('validation-failed', {
          fields: issues.map((issue) => ({
            path: (issue.path ?? [])
              .map((part) => String(typeof part === 'object' ? part.key : part))
              .join('.'),
            code: (issue as { code?: string }).code ?? 'invalid',
          })),
        }),
    }),
  )
  app.enableShutdownHooks()
  return app
}
