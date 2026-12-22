import { createHash, timingSafeEqual } from 'node:crypto'
import { ROUTES } from '@kvartplata/contracts'
import { instantOf, type Clock } from '@kvartplata/db'
import { Body, Controller, Headers, Inject } from '@nestjs/common'
import { Endpoint } from '../common/endpoint.ts'
import { ApiProblem } from '../common/problem.ts'
import { CLOCK, CONFIG } from '../common/tokens.ts'
import type { Config } from '../config/config.ts'

const digest = (value: string): Buffer => createHash('sha256').update(value).digest()

/** Registered only when the test clock is switched on. */
@Controller()
export class TestClockController {
  private readonly clock: Clock
  private readonly config: Config

  constructor(@Inject(CLOCK) clock: Clock, @Inject(CONFIG) config: Config) {
    this.clock = clock
    this.config = config
  }

  @Endpoint('setTestClock')
  async set(
    @Headers('x-test-secret') secret: string | undefined,
    @Body({ schema: ROUTES.setTestClock.body }) body: { now: string },
  ): Promise<void> {
    const expected = this.config.CLOCK_SECRET ?? ''
    if (expected === '' || !timingSafeEqual(digest(secret ?? ''), digest(expected))) {
      throw new ApiProblem('forbidden')
    }
    await this.clock.setOffset(instantOf(body.now).getTime() - this.clock.system().getTime())
  }
}
