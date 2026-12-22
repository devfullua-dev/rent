import {
  dispatchJobs,
  errorFields,
  withRequestId,
  type Clock,
  type Database,
  type JobQueue,
  type Logger,
} from '@kvartplata/db'
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common'
import type { Config } from '../config/config.ts'
import { CLOCK, CONFIG, DATABASE, LOGGER, QUEUE } from '../common/tokens.ts'

/**
 * The only place that puts jobs into the queue. What to run is read from PostgreSQL, so the
 * timers here lose nothing when the process restarts.
 */
@Injectable()
export class JobRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly database: Database
  private readonly queue: JobQueue
  private readonly clock: Clock
  private readonly config: Config
  private readonly logger: Logger
  private readonly timers: NodeJS.Timeout[] = []
  private running: Promise<void> | null = null
  private again = false
  private stopped = false

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(QUEUE) queue: JobQueue,
    @Inject(CLOCK) clock: Clock,
    @Inject(CONFIG) config: Config,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.database = database
    this.queue = queue
    this.clock = clock
    this.config = config
    this.logger = logger
  }

  onApplicationBootstrap(): void {
    const { DISPATCH_INTERVAL_MS, REMINDER_TICK_MS } = this.config
    const dispatch = setInterval(() => {
      this.kick()
    }, DISPATCH_INTERVAL_MS)
    // Kept up to date while running, not only at start: FLUSHALL removes the schedule.
    const schedule = setInterval(() => {
      void this.schedule()
    }, REMINDER_TICK_MS)
    this.timers.push(dispatch, schedule)
    void this.schedule()
    this.kick()
  }

  /** Sends what is waiting, without making the caller wait for Redis. */
  kick(): void {
    if (this.stopped) return
    if (this.running) {
      this.again = true
      return
    }
    this.running = this.dispatch().finally(() => {
      this.running = null
      if (!this.again) return
      this.again = false
      this.kick()
    })
  }

  private async dispatch(): Promise<void> {
    try {
      await dispatchJobs(this.database.db, this.queue, {
        now: this.clock.system(),
        leaseMs: this.config.DISPATCH_LEASE_MS,
      })
    } catch (error) {
      this.logger.warn(errorFields(error), 'jobs could not be sent, they wait in the database')
    }
  }

  private async schedule(): Promise<void> {
    await withRequestId('scheduler', async () => {
      try {
        const data = { requestId: 'scheduler' }
        await this.queue.schedule('reminder.tick', data, this.config.REMINDER_TICK_MS)
      } catch (error) {
        this.logger.warn(errorFields(error), 'the reminder schedule could not be kept up')
      }
    })
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true
    for (const timer of this.timers) clearInterval(timer)
    await this.running
  }
}
