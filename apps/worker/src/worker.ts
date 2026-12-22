import { JOB_CATALOG, type JobName, type JobPayload } from '@kvartplata/contracts'
import {
  calculatePeriod,
  createClock,
  createJobWorker,
  createLogger,
  ensurePeriods,
  errorFields,
  failJob,
  noteFailure,
  openDatabase,
  processStatement,
  rejectStatement,
  remindOfReadings,
  RepositoryError,
  runJob,
  withRequestId,
  type Clock,
  type Database,
  type JobRun,
  type Logger,
} from '@kvartplata/db'
import { DomainError } from '@kvartplata/domain'
import type { Config } from './config/config.ts'

/** Unexpected failures after which a job is given up and shown as failed. */
const MAX_FAILURES = 9

interface Context {
  database: Database
  clock: Clock
  logger: Logger
}

/** The outbox row a queued job stands for; its id is `<row>-<attempt>`. */
const outboxIdOf = (jobId: string): string => jobId.slice(0, 36)

async function parseStatementJob(
  { database, clock, logger }: Context,
  id: string,
  { statementId }: JobPayload<'statement.parse'>,
): Promise<void> {
  const now = await clock.now()
  let outcome: { added: number; duplicates: number; unrecognised: number } | null = null
  let allocations: string[] = []
  const ran = await runJob(database.db, { id, ledger: 'shared', now }, async (tx) => {
    const result = await processStatement(tx, statementId, now)
    allocations = result.allocationIds
    const { added, duplicates, unrecognised } = result
    outcome = { added, duplicates, unrecognised }
  })
  if (!ran) return
  // Said after the commit, so that every line is about something that happened.
  logger.info({ statementId, ...(outcome as object | null) }, 'statement imported')
  for (const allocationId of allocations) {
    logger.info({ statementId, allocationId }, 'payment received notification')
  }
}

async function calculatePeriodJob(
  { database, clock, logger }: Context,
  id: string,
  { month }: JobPayload<'period.calculate'>,
): Promise<void> {
  const now = await clock.now()
  await ensurePeriods(database.db, now)
  const ran = await runJob(database.db, { id, ledger: 'exclusive', now }, (tx) =>
    calculatePeriod(tx, month, now),
  )
  if (ran) logger.info({ month }, 'period calculated')
}

/** Repeating is harmless: periods and reminders are written once, whoever gets there first. */
async function reminderTick({ database, clock, logger }: Context): Promise<void> {
  const now = await clock.now()
  await ensurePeriods(database.db, now)
  const reminders = await remindOfReadings(database.db, now)
  if (reminders > 0) logger.info({ reminders }, 'reading reminders written')
}

/** A short code of an expected refusal, or `null` for anything else. */
function refusalOf(error: unknown): string | null {
  if (error instanceof RepositoryError) return error.details[0] ?? error.code
  return error instanceof DomainError ? error.code : null
}

async function refuse(context: Context, job: JobRun, error: unknown, code: string): Promise<void> {
  const { database, clock, logger } = context
  logger.warn({ job: job.name, code }, 'job refused')
  // A tick comes from the schedule and has no row of its own.
  if (job.name === 'reminder.tick') return
  const input = { id: outboxIdOf(job.id), error: code, now: await clock.now() }
  await failJob(database.db, input, async (tx) => {
    if (job.name !== 'statement.parse') return
    const { statementId } = JOB_CATALOG['statement.parse'].parse(job.data)
    const lines = error instanceof RepositoryError ? error.lines : []
    await rejectStatement(tx, statementId, lines)
  })
}

async function run(context: Context, job: JobRun): Promise<void> {
  const id = outboxIdOf(job.id)
  switch (job.name as JobName) {
    case 'statement.parse':
      await parseStatementJob(context, id, JOB_CATALOG['statement.parse'].parse(job.data))
      return
    case 'period.calculate':
      await calculatePeriodJob(context, id, JOB_CATALOG['period.calculate'].parse(job.data))
      return
    case 'reminder.tick':
      JOB_CATALOG['reminder.tick'].parse(job.data)
      await reminderTick(context)
      return
    default:
      // A newer API asked for it: it stays in the database until a newer worker takes it.
      context.logger.warn({ job: job.name }, 'job unknown to this version, left waiting')
  }
}

async function handle(context: Context, job: JobRun): Promise<void> {
  try {
    await run(context, job)
  } catch (error) {
    if (error instanceof DomainError && error.code === 'engine-outdated') {
      // Not a failure: newer rules wait for a newer worker, the row stays unfinished.
      context.logger.warn({ job: job.name }, 'rules are newer than this worker, left waiting')
      return
    }
    // A payload that does not pass its schema never will.
    const invalid = error instanceof Error && error.name === 'ZodError'
    const code = invalid ? 'invalid-payload' : refusalOf(error)
    if (code !== null) {
      await refuse(context, job, error, code)
      return
    }
    context.logger.error({ job: job.name, ...errorFields(error) }, 'job failed')
    const failures =
      job.name === 'reminder.tick' ? 0 : await noteFailure(context.database.db, outboxIdOf(job.id))
    if (failures >= MAX_FAILURES) await refuse(context, job, error, 'gave-up')
    else throw error
  }
}

/** The request id the job came with, so its lines can be traced to the request. */
function requestIdOf(job: JobRun): string {
  const { requestId } = (job.data ?? {}) as { requestId?: unknown }
  return typeof requestId === 'string' && requestId !== '' ? requestId : `job-${job.id}`
}

export interface RunningWorker {
  close: () => Promise<void>
}

export function startWorker(
  config: Config,
  logger: Logger = createLogger(config.LOG_LEVEL),
): RunningWorker {
  const database = openDatabase(
    config.DATABASE_URL,
    (error) => {
      logger.warn(errorFields(error), 'database')
    },
    config.DB_POOL_SIZE,
  )
  const clock = createClock(database.db, { offsetEnabled: config.CLOCK_OFFSET_ENABLED })
  const context = { database, clock, logger }
  const worker = createJobWorker(
    config.REDIS_URL,
    (job) => withRequestId(requestIdOf(job), () => handle(context, job)),
    (error) => {
      logger.debug(errorFields(error), 'queue')
    },
    config.WORKER_CONCURRENCY,
  )
  return {
    close: async () => {
      await worker.close()
      await database.close()
    },
  }
}
