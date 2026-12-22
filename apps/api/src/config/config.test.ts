import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { configSchema, loadConfig } from './config.ts'

const example = readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf8')
const required = { DATABASE_URL: 'postgres://localhost/a', REDIS_URL: 'redis://localhost' }

describe('api configuration', () => {
  it('is listed completely in .env.example, which parses as written', () => {
    const lines = example.split('\n').filter((line) => /^[A-Z_]+=/.test(line))
    const values = Object.fromEntries(
      lines.map((line): [string, string] => {
        const at = line.indexOf('=')
        return [line.slice(0, at), line.slice(at + 1)]
      }),
    )
    expect(Object.keys(configSchema.shape).filter((key) => !(key in values))).toEqual([])
    expect(loadConfig(values).CLOCK_OFFSET_ENABLED).toBe(false)
  })

  it('keeps test features off and names what is wrong without its value', () => {
    expect(loadConfig(required)).toMatchObject({ CLOCK_OFFSET_ENABLED: false, COOKIE_SECURE: true })
    expect(() => loadConfig({ ...required, PORT: '3e3' })).toThrow(/PORT/)
    expect(() => loadConfig({ REDIS_URL: required.REDIS_URL })).toThrow(/DATABASE_URL/)
    expect(() => loadConfig({ ...required, CLOCK_OFFSET_ENABLED: 'true' })).toThrow(/CLOCK_SECRET/)
  })
})
