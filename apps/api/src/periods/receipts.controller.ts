import {
  kopiykasSchema,
  receiptLineSchema,
  ROUTES,
  type ReceiptView,
  type User,
} from '@kvartplata/contracts'
import {
  findReceipt,
  placeOf,
  receiptFigures,
  receiptHolder,
  type Cache,
  type Database,
  type ReceiptHolder,
} from '@kvartplata/db'
import { Controller, Inject, Param } from '@nestjs/common'
import { z } from 'zod'
import { CurrentUser, Endpoint } from '../common/endpoint.ts'
import { ApiProblem } from '../common/problem.ts'
import { CACHE, DATABASE } from '../common/tokens.ts'

/** What a closed receipt froze. Names and addresses are read every time. */
const frozenSchema = z.object({
  openingDebt: kopiykasSchema,
  payments: kopiykasSchema,
  total: kopiykasSchema,
  lines: z.array(receiptLineSchema),
})
const VERSION = 1
const TTL_SECONDS = 3600

@Controller()
export class ReceiptsController {
  private readonly database: Database
  private readonly cache: Cache

  constructor(@Inject(DATABASE) database: Database, @Inject(CACHE) cache: Cache) {
    this.database = database
    this.cache = cache
  }

  @Endpoint('receipt')
  async one(
    @CurrentUser() user: User,
    @Param({ schema: ROUTES.receipt.params })
    { accountId, month }: { accountId: string; month: string },
  ): Promise<ReceiptView> {
    const { db } = this.database
    const holder = await receiptHolder(db, accountId)
    if (!holder) throw new ApiProblem('not-found')
    // Before the cache is looked at.
    if (!(await this.mayRead(user, holder))) throw new ApiProblem('forbidden')
    const receipt = await findReceipt(db, accountId, month)
    // A preliminary calculation is the accountant's alone.
    if (!receipt || (!receipt.closed && user.role !== 'accountant')) {
      throw new ApiProblem('not-found')
    }
    if (!receipt.closed) {
      return { ...holder, ...receipt.figures, month, closed: false, stale: receipt.stale }
    }
    const { id, closedAt } = receipt
    const frozen = await this.cache.read(
      {
        // The time of closing keeps a restored database from being answered with old figures.
        key: `receipt:${id}:${String(closedAt.getTime())}`,
        version: VERSION,
        schema: frozenSchema,
        ttlSeconds: TTL_SECONDS,
      },
      () => receiptFigures(db, id),
    )
    return { ...holder, ...frozen, month, closed: true, stale: false }
  }

  /** An owner reads the accounts that are or were theirs, a manager those of their houses. */
  private async mayRead(user: User, holder: ReceiptHolder): Promise<boolean> {
    if (user.role === 'accountant') return true
    if (user.role === 'owner') return holder.ownerId === user.id
    const object = { kind: 'account' as const, id: holder.accountId }
    return (await placeOf(this.database.db, object, user.id))?.managed === true
  }
}
