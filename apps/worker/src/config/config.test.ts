import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { configSchema, loadConfig } from './config.ts'

const example = readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf8')

describe('worker configuration', () => {
  it('is listed completely in .env.example', () => {
    const missing = Object.keys(configSchema.shape).filter((key) => !example.includes(`\n${key}=`))
    expect(missing).toEqual([])
  })

  it('refuses to start without the addresses', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL, REDIS_URL/)
  })
})
