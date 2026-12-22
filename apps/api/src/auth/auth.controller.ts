import { ROUTES, type Locale, type User } from '@kvartplata/contracts'
import {
  endSession,
  listUsers,
  SESSION_LIFETIME_MS,
  setLocale,
  startSession,
  type Clock,
  type Database,
} from '@kvartplata/db'
import { Body, Controller, Inject, Res } from '@nestjs/common'
import { CurrentUser, Endpoint, SessionToken } from '../common/endpoint.ts'
import { ApiProblem } from '../common/problem.ts'
import { sessionCookie } from '../common/session-cookie.ts'
import { CLOCK, CONFIG, DATABASE } from '../common/tokens.ts'
import type { Config } from '../config/config.ts'

interface CookieReply {
  setHeader: (name: string, value: string) => void
}

@Controller()
export class AuthController {
  private readonly database: Database
  private readonly clock: Clock
  private readonly config: Config

  constructor(
    @Inject(DATABASE) database: Database,
    @Inject(CLOCK) clock: Clock,
    @Inject(CONFIG) config: Config,
  ) {
    this.database = database
    this.clock = clock
    this.config = config
  }

  @Endpoint('listUsers')
  async users(): Promise<{ users: User[] }> {
    return { users: await listUsers(this.database.db) }
  }

  @Endpoint('signIn')
  async signIn(
    @Body({ schema: ROUTES.signIn.body }) body: { userId: string },
    @Res({ passthrough: true }) reply: CookieReply,
  ): Promise<User> {
    const session = await startSession(this.database.db, body.userId, this.clock.system())
    if (!session) throw new ApiProblem('not-found')
    this.cookie(reply, session.token, SESSION_LIFETIME_MS / 1000)
    return session.user
  }

  @Endpoint('signOut')
  async signOut(
    @SessionToken() token: string,
    @Res({ passthrough: true }) reply: CookieReply,
  ): Promise<void> {
    await endSession(this.database.db, token)
    this.cookie(reply, '', 0)
  }

  @Endpoint('currentUser')
  me(@CurrentUser() user: User): User {
    return user
  }

  @Endpoint('setLocale')
  async locale(
    @CurrentUser() user: User,
    @Body({ schema: ROUTES.setLocale.body }) body: { locale: Locale },
  ): Promise<User> {
    await setLocale(this.database.db, user.id, body.locale)
    return { ...user, locale: body.locale }
  }

  private cookie(reply: CookieReply, token: string, maxAge: number): void {
    reply.setHeader('set-cookie', sessionCookie(token, maxAge, this.config.COOKIE_SECURE))
  }
}
