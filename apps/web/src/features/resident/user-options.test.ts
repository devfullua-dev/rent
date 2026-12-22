import type { User } from '@kvartplata/contracts'
import { describe, expect, it } from 'vitest'
import type { Translate } from '../../lib/i18n.ts'
import { userOptions } from './user-options.ts'

const stub: Translate = (key, values) => [key, ...Object.values(values ?? {})].join('|')
const user = (id: string, name: string, role: User['role']): User => ({
  id,
  name,
  role,
  locale: 'uk',
})

describe('choices of the sign-in form', () => {
  const options = userOptions(stub, [
    user('aaaaaaaa-1', 'Same', 'owner'),
    user('bbbbbbbb-2', 'Same', 'owner'),
    user('cccccccc-3', 'Same', 'manager'),
  ])

  it('picks nobody by default', () => {
    expect(options[0]?.value).toBe('')
  })

  it('tells apart only people with the same name and role', () => {
    expect(options.slice(1).map((option) => option.label)).toEqual([
      'login.option|login.role.owner|Same (aaaaaaaa)',
      'login.option|login.role.owner|Same (bbbbbbbb)',
      'login.option|login.role.manager|Same',
    ])
  })
})
