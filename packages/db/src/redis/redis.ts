import { Redis } from 'ioredis'
import type { z } from 'zod'

/** The only module that talks to Redis. */
export const CACHE_PREFIX = 'kvartplata:cache:'
export const QUEUE_PREFIX = 'kvartplata:bull'

export interface CacheEntry<T> {
  key: string
  /** The shape of the value: a new shape gets a new number, so versions never mix. */
  version: number
  schema: z.ZodType<T>
  ttlSeconds: number
}

export interface Cache {
  /** The cached value, or the loaded one; concurrent misses share one load. */
  read: <T>(entry: CacheEntry<T>, load: () => Promise<T>) => Promise<T>
  drop: (entry: Pick<CacheEntry<unknown>, 'key' | 'version'>) => Promise<void>
  close: () => void
}

const keyOf = ({ key, version }: Pick<CacheEntry<unknown>, 'key' | 'version'>): string =>
  `${CACHE_PREFIX}v${String(version)}:${key}`

/** A cache that only speeds things up: with Redis down every read is a miss, at once. */
export function createCache(url: string, onError: (error: unknown) => void): Cache {
  const redis = new Redis(url, {
    maxRetriesPerRequest: 0,
    enableOfflineQueue: false,
    connectTimeout: 1000,
    commandTimeout: 1000,
  })
  redis.on('error', onError)
  const ready = new Promise<void>((resolve) => {
    redis.once('ready', resolve)
    redis.once('error', () => {
      resolve()
    })
  })
  const flights = new Map<string, { id: symbol; value: Promise<unknown> }>()

  const stored = async <T>(key: string, schema: z.ZodType<T>): Promise<{ value: T } | null> => {
    try {
      await ready
      const text = await redis.get(key)
      if (text === null) return null
      const parsed = schema.safeParse(JSON.parse(text))
      return parsed.success ? { value: parsed.data } : null
    } catch (error) {
      onError(error)
      return null
    }
  }

  const fill = async <T>(
    key: string,
    { schema, ttlSeconds }: CacheEntry<T>,
    load: () => Promise<T>,
    flight: symbol,
  ): Promise<T> => {
    const found = await stored(key, schema)
    if (found) return found.value
    const value = await load()
    // Dropped while loading: the value may be older than the change that dropped it.
    if (flights.get(key)?.id !== flight) return value
    try {
      await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds)
    } catch (error) {
      onError(error)
    }
    return value
  }

  return {
    read: <T>(entry: CacheEntry<T>, load: () => Promise<T>): Promise<T> => {
      const key = keyOf(entry)
      const running = flights.get(key)
      if (running) return running.value as Promise<T>
      const id = Symbol(key)
      const value = fill(key, entry, load, id).finally(() => {
        if (flights.get(key)?.id === id) flights.delete(key)
      })
      flights.set(key, { id, value })
      return value
    },
    drop: async (entry) => {
      // A load of this copy that started before the change must not put the old value back. A
      // load running in another copy can; the time to live bounds how long that is seen.
      flights.delete(keyOf(entry))
      try {
        await ready
        await redis.del(keyOf(entry))
      } catch (error) {
        onError(error)
      }
    },
    close: () => {
      redis.disconnect()
    },
  }
}
