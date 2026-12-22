import { describe, expect, it } from 'vitest'
import { parseSessionCookie } from './session-cookie.ts'

const token = 'a'.repeat(43)
const parse = (header: string | null) => parseSessionCookie(header, 'kv_session')
const header = `kv_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`

describe('session cookie of the sign-in answer', () => {
  it('reads the token, the lifetime and the secure flag', () => {
    expect(parse(header)).toEqual({ token, maxAge: 2_592_000, secure: false })
    expect(parse(`${header}; Secure`)?.secure).toBe(true)
  })

  it('refuses anything incomplete or malformed', () => {
    for (const bad of [
      null,
      '',
      `other=${token}; Max-Age=10`,
      'kv_session=short; Max-Age=10',
      `kv_session=${token}`,
      `kv_session=${token}; Max-Age=0`,
      `kv_session=${token}; Max-Age=1.5`,
      `kv_session=${token}; Max-Age=10; Max-Age=20`,
    ]) {
      expect(parse(bad)).toBeNull()
    }
  })
})
