import 'server-only'
import type { User } from '@kvartplata/contracts'
import { unstable_cache } from 'next/cache'
import { requestId, send } from '../../server/api.ts'
import { tags } from '../../server/cache.ts'

/** The list is public and read before sign-in, so it cannot go through `readCached`. */
export async function signInUsers(): Promise<User[]> {
  const id = await requestId()
  const load = unstable_cache(
    async (): Promise<User[]> => {
      const result = await send('listUsers', {}, { token: undefined, id })
      // A failure is thrown, so it is never kept.
      if (!result.ok) throw new Error(`api: ${result.code}`)
      return result.data.users
    },
    ['listUsers'],
    { tags: [tags.users], revalidate: 60 },
  )
  return load()
}
