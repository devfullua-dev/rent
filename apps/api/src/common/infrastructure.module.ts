import {
  createCache,
  createClock,
  createJobQueue,
  errorFields,
  openDatabase,
  type Cache,
  type Database,
  type JobQueue,
  type Logger,
} from '@kvartplata/db'
import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
  type Provider,
} from '@nestjs/common'
import type { Config } from '../config/config.ts'
import { JobRunner } from '../jobs/job-runner.service.ts'
import { CACHE, CLOCK, CONFIG, DATABASE, LOGGER, QUEUE } from './tokens.ts'

@Global()
@Module({})
export class InfrastructureModule implements OnApplicationShutdown {
  private readonly database: Database
  private readonly cache: Cache
  private readonly queue: JobQueue

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(CACHE) cache: Cache,
    @Inject(QUEUE) queue: JobQueue,
  ) {
    this.database = database
    this.cache = cache
    this.queue = queue
  }

  static register(config: Config, logger: Logger): DynamicModule {
    const failure = (what: string) => (error: unknown) => {
      logger.warn(errorFields(error), what)
    }
    const database = openDatabase(config.DATABASE_URL, failure('database'), config.DB_POOL_SIZE)
    const providers: Provider[] = [
      { provide: CONFIG, useValue: config },
      { provide: LOGGER, useValue: logger },
      { provide: DATABASE, useValue: database },
      {
        provide: CLOCK,
        useValue: createClock(database.db, { offsetEnabled: config.CLOCK_OFFSET_ENABLED }),
      },
      // A lost Redis is expected to happen; it is reported quietly, as it repeats.
      {
        provide: CACHE,
        useValue: createCache(config.REDIS_URL, (error) => {
          logger.debug(errorFields(error), 'cache')
        }),
      },
      {
        provide: QUEUE,
        useValue: createJobQueue(config.REDIS_URL, (error) => {
          logger.debug(errorFields(error), 'queue')
        }),
      },
      JobRunner,
    ]
    return { module: InfrastructureModule, providers, exports: providers }
  }

  // Runs after the shutdown hooks of the services that use these.
  async onApplicationShutdown(): Promise<void> {
    this.cache.close()
    await this.queue.close()
    await this.database.close()
  }
}
