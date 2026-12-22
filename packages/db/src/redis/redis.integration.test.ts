import { setTimeout } from 'node:timers/promises'
import { Redis } from 'ioredis'
import { afterAll, describe, expect, inject, it } from 'vitest'
import { z } from 'zod'
import { CACHE_PREFIX, createCache, QUEUE_PREFIX } from './redis.ts'

const errors: unknown[] = []
const cache = createCache(inject('redisUrl'), (error) => errors.push(error))
const raw = new Redis(inject('redisUrl'))
afterAll(() => {
  cache.close()
  raw.disconnect()
})

const entry = { key: 'flats', version: 1, schema: z.object({ count: z.int() }), ttlSeconds: 60 }
const loader = (count: number) => {
  const calls = { number: 0 }
  return {
    calls,
    load: () => {
      calls.number += 1
      return Promise.resolve({ count })
    },
  }
}

describe('cache', () => {
  it('stores under the prefix with a time to live and loads once', async () => {
    const source = loader(1)
    const read = () => cache.read(entry, source.load)
    await expect(Promise.all([read(), read(), read()])).resolves.toHaveLength(3)
    await expect(read()).resolves.toEqual({ count: 1 })
    expect(source.calls.number).toBe(1)
    await expect(raw.keys('*')).resolves.toEqual([`${CACHE_PREFIX}v1:flats`])
    await expect(raw.ttl(`${CACHE_PREFIX}v1:flats`)).resolves.toBeGreaterThan(0)
    expect(QUEUE_PREFIX.startsWith(CACHE_PREFIX)).toBe(false)
  })

  it('keeps shapes apart and treats a foreign value as a miss', async () => {
    await raw.set(`${CACHE_PREFIX}v2:flats`, '{"count":"old"}')
    await raw.set(`${CACHE_PREFIX}v3:flats`, 'not json')
    await expect(cache.read({ ...entry, version: 2 }, loader(2).load)).resolves.toEqual({ count: 2 })
    await expect(cache.read({ ...entry, version: 3 }, loader(3).load)).resolves.toEqual({ count: 3 })
    await cache.drop(entry)
    await expect(cache.read(entry, loader(4).load)).resolves.toEqual({ count: 4 })
  })

  it('does not keep a value that was dropped while it was loading', async () => {
    await raw.flushall()
    const started = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<{ count: number }>()
    const stale = cache.read(entry, () => {
      started.resolve(undefined)
      return release.promise
    })
    await started.promise
    await cache.drop(entry)
    release.resolve({ count: 7 })
    await expect(stale).resolves.toEqual({ count: 7 })
    await expect(cache.read(entry, loader(8).load)).resolves.toEqual({ count: 8 })
  })

  it('survives FLUSHALL by loading again', async () => {
    await raw.flushall()
    await expect(cache.read(entry, loader(5).load)).resolves.toEqual({ count: 5 })
  })

  it('is only a miss when Redis is not there', async () => {
    const lost: unknown[] = []
    const down = createCache('redis://127.0.0.1:1', (error) => lost.push(error))
    await expect(down.read(entry, loader(6).load)).resolves.toEqual({ count: 6 })
    await down.drop(entry)
    await setTimeout(0)
    down.close()
    expect(lost.length).toBeGreaterThan(0)
  })
})
