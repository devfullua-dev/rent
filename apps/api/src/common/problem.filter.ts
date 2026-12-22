import { PROBLEM_CONTENT_TYPE } from '@kvartplata/contracts'
import { errorFields, type Logger } from '@kvartplata/db'
import { Catch, Inject, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common'
import { ApiProblem, problemBody, toProblem } from './problem.ts'
import { LOGGER } from './tokens.ts'

interface Reply {
  headersSent: boolean
  status: (code: number) => Reply
  type: (value: string) => Reply
  send: (body: string) => void
}

/** Every failure answers as `application/problem+json`. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger: Logger

  constructor(@Inject(LOGGER) logger: Logger) {
    this.logger = logger
  }

  catch(error: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<Reply>()
    let problem = toProblem(error)
    if (!problem) {
      this.logger.error(errorFields(error), 'unexpected error')
      problem = new ApiProblem('internal')
    }
    if (reply.headersSent) return
    const body = problemBody(problem)
    reply.status(body.status).type(PROBLEM_CONTENT_TYPE).send(JSON.stringify(body))
  }
}
