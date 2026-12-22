export interface SessionCookie {
  token: string
  /** Seconds. */
  maxAge: number
  secure: boolean
}

/** The `Set-Cookie` of the sign-in answer; `null` for anything but a complete session cookie. */
export function parseSessionCookie(header: string | null, name: string): SessionCookie | null {
  const [first = '', ...attributes] = (header ?? '').split(';').map((part) => part.trim())
  const token = first.startsWith(`${name}=`) ? first.slice(name.length + 1) : ''
  if (!/^[\w-]{43}$/.test(token)) return null
  const ages = attributes.flatMap((part) => /^max-age=([1-9]\d{0,8})$/i.exec(part)?.[1] ?? [])
  const [age, ...others] = ages
  if (age === undefined || others.length > 0) return null
  const secure = attributes.some((part) => part.toLowerCase() === 'secure')
  return { token, maxAge: Number(age), secure }
}
