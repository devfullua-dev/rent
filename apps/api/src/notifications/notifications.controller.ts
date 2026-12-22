import type { User } from '@kvartplata/contracts'
import { notificationsOf, type Database } from '@kvartplata/db'
import { Controller, Inject } from '@nestjs/common'
import { CurrentUser, Endpoint } from '../common/endpoint.ts'
import { DATABASE } from '../common/tokens.ts'

@Controller()
export class NotificationsController {
  private readonly database: Database

  constructor(@Inject(DATABASE) database: Database) {
    this.database = database
  }

  @Endpoint('notifications')
  async list(@CurrentUser() user: User) {
    const rows = await notificationsOf(this.database.db, user.id)
    return {
      notifications: rows.map(({ createdAt, ...rest }) => ({
        ...rest,
        createdAt: createdAt.toISOString(),
      })),
    }
  }
}
