import 'server-only'
import type { RouteName } from '@kvartplata/contracts'
import { unstable_cache } from 'next/cache'
import { refuse, requestId, send, sessionToken, type Answer, type Failure } from './api.ts'
import { requireUser } from './session.ts'

/** Only data that a Server Action changes is cached; what the worker changes is read live. */
export const tags = {
  users: 'users',
  /** The list of closed receipts: changed by closing a period. */
  receipts: 'receipts',
  house: (houseId: string) => `house:${houseId}`,
}

class Refused extends Error {
  readonly failure: Failure

  constructor(failure: Failure) {
    super(failure.code)
    this.failure = failure
  }
}

/** Data of a page that is kept until an action expires one of its tags, at most a minute. */
export async function readCached<Name extends RouteName>(
  name: Name,
  cacheTags: string[],
  params: Record<string, string> = {},
): Promise<Answer<Name>> {
  // The session is checked on every request; the answer is kept per user.
  const user = await requireUser()
  const context = { token: await sessionToken(), id: await requestId() }
  const load = unstable_cache(
    async (): Promise<Answer<Name>> => {
      const result = await send(name, { params }, context)
      // A refusal is thrown, so it is never kept.
      if (!result.ok) throw new Refused(result)
      return result.data
    },
    [name, JSON.stringify(params), user.id],
    { tags: cacheTags, revalidate: 60 },
  )
  try {
    return await load()
  } catch (error) {
    if (error instanceof Refused) refuse(error.failure)
    throw error
  }
}
