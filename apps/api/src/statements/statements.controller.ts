import { ROUTES, type StatementView, type User } from '@kvartplata/contracts'
import {
  currentRequestId,
  statementById,
  statementList,
  submitStatement,
  type Clock,
  type Database,
  type StatementSummary,
} from '@kvartplata/db'
import { Body, Controller, Inject, Param } from '@nestjs/common'
import { CurrentUser, Endpoint } from '../common/endpoint.ts'
import { ApiProblem } from '../common/problem.ts'
import { CLOCK, DATABASE } from '../common/tokens.ts'
import { JobRunner } from '../jobs/job-runner.service.ts'

const view = ({ uploadedAt, ...rest }: StatementSummary): StatementView => ({
  ...rest,
  uploadedAt: uploadedAt.toISOString(),
})

@Controller()
export class StatementsController {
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

  @Endpoint('uploadStatement')
  async upload(
    @CurrentUser() user: User,
    @Body({ schema: ROUTES.uploadStatement.body }) body: { content: string },
  ): Promise<StatementView> {
    const row = await submitStatement(this.database.db, {
      content: body.content,
      userId: user.id,
      requestId: currentRequestId(),
      now: await this.clock.now(),
    })
    this.jobs.kick()
    const { id, uploadedAt, status, rowCount, added, duplicates, unrecognised, errors } = row
    return view({
      id,
      uploadedAt,
      status,
      rows: rowCount,
      added,
      duplicates,
      unrecognised,
      errors,
    })
  }

  @Endpoint('statements')
  async list(): Promise<{ statements: StatementView[] }> {
    return { statements: (await statementList(this.database.db)).map(view) }
  }

  @Endpoint('statement')
  async one(
    @Param({ schema: ROUTES.statement.params }) { statementId }: { statementId: string },
  ): Promise<StatementView> {
    const found = await statementById(this.database.db, statementId)
    if (!found) throw new ApiProblem('not-found')
    return view(found)
  }
}
