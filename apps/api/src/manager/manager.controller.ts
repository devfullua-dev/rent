import { ROUTES, type User } from '@kvartplata/contracts'
import {
  changeOwner,
  correctApartmentFacts,
  correctHeatReading,
  correctReading,
  decideReading,
  ensurePeriods,
  heatByMonth,
  installHeatMeter,
  houseCorrections,
  houseDetails,
  managedHouses,
  moveOwnership,
  pendingReadings,
  placeOf,
  replaceMeter,
  saveHeatReading,
  userRole,
  type Clock,
  type Database,
  type ManagedObject,
} from '@kvartplata/db'
import { kyivDate, monthOf } from '@kvartplata/domain'
import { Body, Controller, Inject, Param } from '@nestjs/common'
import { CurrentUser, Endpoint } from '../common/endpoint.ts'
import { ApiProblem } from '../common/problem.ts'
import { CLOCK, DATABASE } from '../common/tokens.ts'

interface HouseParams {
  houseId: string
}

interface Why {
  reason: string
  idempotencyKey: string
}

@Controller()
export class ManagerController {
  private readonly database: Database
  private readonly clock: Clock

  constructor(@Inject(DATABASE) database: Database, @Inject(CLOCK) clock: Clock) {
    this.database = database
    this.clock = clock
  }

  @Endpoint('houses')
  async houses(@CurrentUser() user: User) {
    return { houses: await managedHouses(this.database.db, user.id) }
  }

  @Endpoint('house')
  async house(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.house.params }) { houseId }: HouseParams,
  ) {
    await this.assertRuns(user, { kind: 'house', id: houseId })
    return houseDetails(this.database.db, houseId, kyivDate(await this.clock.now()))
  }

  @Endpoint('anomalies')
  async anomalies(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.anomalies.params }) { houseId }: HouseParams,
  ) {
    await this.assertRuns(user, { kind: 'house', id: houseId })
    const rows = await pendingReadings(this.database.db, houseId)
    return {
      anomalies: rows.map((row) => ({ ...row, submittedAt: row.submittedAt.toISOString() })),
    }
  }

  @Endpoint('decideReading')
  async decide(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.decideReading.params }) { readingId }: { readingId: string },
    @Body({ schema: ROUTES.decideReading.body })
    { decision }: { decision: 'accepted' | 'rejected' },
  ): Promise<void> {
    await this.assertRuns(user, { kind: 'reading', id: readingId })
    const now = await this.clock.now()
    await decideReading(this.database.db, { readingId, decision, userId: user.id, now })
  }

  @Endpoint('replaceMeter')
  async replace(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.replaceMeter.params }) { meterId }: { meterId: string },
    @Body({ schema: ROUTES.replaceMeter.body })
    body: { finalValue: number; serial: string; initialValue: number },
  ) {
    await this.assertRuns(user, { kind: 'meter', id: meterId })
    const now = await this.clock.now()
    return { id: await replaceMeter(this.database.db, { ...body, meterId, now }) }
  }

  @Endpoint('installHeatMeter')
  async installHeat(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.installHeatMeter.params }) { apartmentId }: { apartmentId: string },
    @Body({ schema: ROUTES.installHeatMeter.body })
    body: { serial: string; initialValue: number },
  ) {
    await this.assertRuns(user, { kind: 'apartment', id: apartmentId })
    const now = await this.clock.now()
    return { id: await installHeatMeter(this.database.db, { ...body, apartmentId, now }) }
  }

  @Endpoint('heatReadings')
  async heat(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.heatReadings.params }) { houseId }: HouseParams,
  ) {
    await this.assertRuns(user, { kind: 'house', id: houseId })
    await ensurePeriods(this.database.db, await this.clock.now())
    return { readings: await heatByMonth(this.database.db, houseId) }
  }

  @Endpoint('saveHeat')
  async saveHeat(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.saveHeat.params }) { houseId }: HouseParams,
    @Body({ schema: ROUTES.saveHeat.body }) body: { month: string; consumption: number },
  ): Promise<void> {
    await this.assertRuns(user, { kind: 'house', id: houseId })
    await ensurePeriods(this.database.db, await this.clock.now())
    await saveHeatReading(this.database.db, { ...body, houseId })
  }

  @Endpoint('corrections')
  async corrections(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.corrections.params }) { houseId }: HouseParams,
  ) {
    await this.assertRuns(user, { kind: 'house', id: houseId })
    const rows = await houseCorrections(this.database.db, houseId)
    return {
      corrections: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    }
  }

  @Endpoint('correctReading')
  async correctReading(
    @CurrentUser() user: User,
    @Body({ schema: ROUTES.correctReading.body })
    body: Why & { meterId: string; month: string; value: number },
  ) {
    await this.assertRuns(user, { kind: 'meter', id: body.meterId })
    const by = await this.author(user)
    // A month that has not started has no reading to correct.
    if (body.month > monthOf(kyivDate(by.now))) {
      throw new ApiProblem('validation-failed', { fields: [{ path: 'month', code: 'too_big' }] })
    }
    return { id: await correctReading(this.database.db, { ...body, ...by }) }
  }

  @Endpoint('correctFacts')
  async correctFacts(
    @CurrentUser() user: User,
    @Body({ schema: ROUTES.correctFacts.body })
    body: Why & { apartmentId: string; validFrom: string; area: number; residents: number },
  ) {
    await this.assertRuns(user, { kind: 'apartment', id: body.apartmentId })
    const by = await this.author(user)
    return { id: await correctApartmentFacts(this.database.db, { ...body, ...by }) }
  }

  @Endpoint('changeOwner')
  async changeOwner(
    @CurrentUser() user: User,
    @Body({ schema: ROUTES.changeOwner.body })
    body: Why & {
      apartmentId: string
      ownerId: string
      accountNumber: string
      validFrom: string
    },
  ) {
    await this.assertRuns(user, { kind: 'apartment', id: body.apartmentId })
    const role = await userRole(this.database.db, body.ownerId)
    if (role === undefined) throw new ApiProblem('not-found')
    if (role !== 'owner') {
      throw new ApiProblem('validation-failed', { fields: [{ path: 'ownerId', code: 'invalid' }] })
    }
    const by = await this.author(user)
    return { id: await changeOwner(this.database.db, { ...body, ...by }) }
  }

  @Endpoint('moveOwnership')
  async moveOwnership(
    @CurrentUser() user: User,
    @Body({ schema: ROUTES.moveOwnership.body })
    body: Why & { accountId: string; validFrom: string },
  ) {
    await this.assertRuns(user, { kind: 'account', id: body.accountId })
    const by = await this.author(user)
    return { id: await moveOwnership(this.database.db, { ...body, ...by }) }
  }

  @Endpoint('correctHeat')
  async correctHeat(
    @CurrentUser() user: User,
    @Body({ schema: ROUTES.correctHeat.body })
    body: Why & { houseId: string; month: string; consumption: number },
  ) {
    await this.assertRuns(user, { kind: 'house', id: body.houseId })
    const by = await this.author(user)
    return { id: await correctHeatReading(this.database.db, { ...body, ...by }) }
  }

  private async assertRuns(user: User, object: ManagedObject): Promise<void> {
    const place = await placeOf(this.database.db, object, user.id)
    if (!place) throw new ApiProblem('not-found')
    if (!place.managed) throw new ApiProblem('forbidden')
  }

  /** Who corrects and when, with the current month's period in place. */
  private async author(user: User): Promise<{ userId: string; now: Date }> {
    const now = await this.clock.now()
    await ensurePeriods(this.database.db, now)
    return { userId: user.id, now }
  }
}
