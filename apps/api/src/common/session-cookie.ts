export const SESSION_COOKIE = 'kv_session'

/** A malformed cookie is no session, not an error. */
export function sessionTokenOf(header: string | string[] | undefined): string | null {
  if (typeof header !== 'string') return null
  for (const part of header.split(';')) {
    const [name, value = ''] = part.trim().split('=')
    if (name === SESSION_COOKIE) return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
  }
  return null
}

export function sessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  const flags = `Path=/; HttpOnly; SameSite=Lax; Max-Age=${String(maxAgeSeconds)}`
  return `${SESSION_COOKIE}=${token}; ${flags}${secure ? '; Secure' : ''}`
}
