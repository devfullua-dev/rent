import { ROUTES, type User } from '@kvartplata/contracts'
import {
  allocatePayment,
  allocationJournal,
  manualAllocationQueue,
  reverseAllocation,
  type Clock,
  type Database,
  type Split,
} from '@kvartplata/db'
import { Body, Controller, Inject, Param } from '@nestjs/common'
import { CurrentUser, Endpoint } from '../common/endpoint.ts'
import { CLOCK, DATABASE } from '../common/tokens.ts'

// PostgreSQL answers in lower case; ids and keys compared in code must match it.
const lower = (id: string): string => id.toLowerCase()

@Controller()
export class PaymentsController {
  private readonly database: Database
  private readonly clock: Clock

  constructor(@Inject(DATABASE) database: Database, @Inject(CLOCK) clock: Clock) {
    this.database = database
    this.clock = clock
  }

  @Endpoint('unallocatedPayments')
  unallocated() {
    return manualAllocationQueue(this.database.db)
  }

  @Endpoint('allocations')
  async allocations() {
    return { allocations: await allocationJournal(this.database.db) }
  }

  @Endpoint('allocatePayment')
  async allocate(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.allocatePayment.params }) { paymentId }: { paymentId: string },
    @Body({ schema: ROUTES.allocatePayment.body })
    body: { parts: Split[]; idempotencyKey: string },
  ): Promise<void> {
    await allocatePayment(this.database.db, {
      paymentId: lower(paymentId),
      parts: body.parts.map((part) => ({ ...part, accountId: lower(part.accountId) })),
      userId: user.id,
      now: await this.clock.now(),
      idempotencyKey: lower(body.idempotencyKey),
    })
  }

  @Endpoint('reverseAllocation')
  async reverse(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.reverseAllocation.params })
    { allocationId }: { allocationId: string },
    @Body({ schema: ROUTES.reverseAllocation.body }) body: { reason: string },
  ): Promise<void> {
    await reverseAllocation(this.database.db, {
      allocationId: lower(allocationId),
      reason: body.reason,
      userId: user.id,
      now: await this.clock.now(),
    })
  }
}
