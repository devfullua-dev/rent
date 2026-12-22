import { ROUTES, type User } from '@kvartplata/contracts'
import {
  ensurePeriods,
  ownerAccounts,
  ownerMeters,
  ownerPayments,
  ownerReceipts,
  submitWaterReadings,
  type Clock,
  type Database,
} from '@kvartplata/db'
import { Body, Controller, Inject } from '@nestjs/common'
import { CurrentUser, Endpoint } from '../common/endpoint.ts'
import { CLOCK, DATABASE } from '../common/tokens.ts'

interface Readings {
  readings: { meterId: string; value: number; idempotencyKey: string }[]
}

@Controller()
export class AccountController {
  private readonly database: Database
  private readonly clock: Clock

  constructor(@Inject(DATABASE) database: Database, @Inject(CLOCK) clock: Clock) {
    this.database = database
    this.clock = clock
  }

  @Endpoint('myAccounts')
  async accounts(@CurrentUser() user: User) {
    return { accounts: await ownerAccounts(this.database.db, user.id, await this.clock.now()) }
  }

  @Endpoint('myMeters')
  async meters(@CurrentUser() user: User) {
    return ownerMeters(this.database.db, user.id, await this.clock.now())
  }

  @Endpoint('myReceipts')
  async receipts(@CurrentUser() user: User) {
    const rows = await ownerReceipts(this.database.db, user.id)
    return { receipts: rows.map((row) => ({ ...row, closedAt: row.closedAt.toISOString() })) }
  }

  @Endpoint('myPayments')
  async payments(@CurrentUser() user: User) {
    return { payments: await ownerPayments(this.database.db, user.id) }
  }

  @Endpoint('submitReadings')
  async submit(
    @CurrentUser() user: User,
    @Body({ schema: ROUTES.submitReadings.body }) body: Readings,
  ) {
    const now = await this.clock.now()
    await ensurePeriods(this.database.db, now)
    const submissions = body.readings.map((reading) => ({ ...reading, userId: user.id }))
    const options = { holderOnly: true }
    return { readings: await submitWaterReadings(this.database.db, submissions, now, options) }
  }
}
