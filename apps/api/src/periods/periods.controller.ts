import { ROUTES, type PeriodView, type ReceiptView } from '@kvartplata/contracts'
import {
  calculationJobKey,
  closePeriod,
  currentRequestId,
  enqueueJob,
  ensurePeriods,
  periodDetails,
  periodStates,
  periodStatus,
  type Clock,
  type Database,
  type PeriodState,
} from '@kvartplata/db'
import { Controller, Inject, Param } from '@nestjs/common'
import { CurrentUser, Endpoint } from '../common/endpoint.ts'
import { ApiProblem } from '../common/problem.ts'
import { CLOCK, DATABASE } from '../common/tokens.ts'
import { JobRunner } from '../jobs/job-runner.service.ts'

const view = ({ closedAt, draft, ...state }: PeriodState): PeriodView => ({
  ...state,
  closedAt: closedAt?.toISOString() ?? null,
  draft: draft && { stale: draft.stale, calculatedAt: draft.calculatedAt.toISOString() },
})

@Controller()
export class PeriodsController {
  private readonly database: Database
  private readonly clock: Clock
  private readonly jobs: JobRunner

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(CLOCK) clock: Clock,
    @Inject(JobRunner) jobs: JobRunner,
  ) {
    this.database = database
    this.clock = clock
    this.jobs = jobs
  }

  @Endpoint('periods')
  async list(): Promise<{ periods: PeriodView[] }> {
    return { periods: (await periodStates(this.database.db)).map(view) }
  }

  @Endpoint('period')
  async one(
    @Param({ schema: ROUTES.period.params }) { month }: { month: string },
  ): Promise<{ period: PeriodView; blockers: string[]; receipts: ReceiptView[] }> {
    const details = await periodDetails(this.database.db, month, await this.clock.now())
    if (!details) throw new ApiProblem('not-found')
    const closed = details.period.status === 'closed'
    return {
      period: view(details.period),
      blockers: details.blockers,
      // What only the access check needs is dropped by the response schema.
      receipts: details.receipts.map((receipt) => ({ ...receipt, month, closed })),
    }
  }

  @Endpoint('calculatePeriod')
  async calculate(
    @Param({ schema: ROUTES.calculatePeriod.params }) { month }: { month: string },
  ): Promise<{ status: 'queued' }> {
    const { db } = this.database
    await ensurePeriods(db, await this.clock.now())
    const status = await periodStatus(db, month)
    if (status === null) throw new ApiProblem('not-found')
    if (status === 'closed') throw new ApiProblem('conflict')
    await enqueueJob(db, {
      job: 'period.calculate',
      key: calculationJobKey(month),
      payload: { requestId: currentRequestId(), month },
      // Orders the jobs of a month, so it must not move with the business clock.
      now: this.clock.system(),
    })
    this.jobs.kick()
    return { status: 'queued' }
  }

  @Endpoint('closePeriod')
  async close(
    @CurrentUser() user: { id: string },
    @Param({ schema: ROUTES.closePeriod.params }) { month }: { month: string },
  ): Promise<PeriodView> {
    const { db } = this.database
    await closePeriod(db, { month, userId: user.id, now: await this.clock.now() })
    const details = (await periodStates(db)).find((state) => state.month === month)
    if (!details) throw new ApiProblem('not-found')
    return view(details)
  }
}
