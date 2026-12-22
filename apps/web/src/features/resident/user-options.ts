import type { User } from '@kvartplata/contracts'
import type { Translate } from '../../lib/i18n.ts'

/**
 * Grouped by role, after an empty choice so that nobody is picked by default. People with the
 * same name and role are told apart by the start of their id.
 */
export function userOptions(t: Translate, users: readonly User[]) {
  const roles = ['owner', 'manager', 'accountant'] as const
  const nameOf = (user: User): string => {
    const namesakes = users.filter((other) => other.role === user.role && other.name === user.name)
    return namesakes.length > 1 ? `${user.name} (${user.id.slice(0, 8)})` : user.name
  }
  const options = roles.flatMap((role) =>
    users
      .filter((user) => user.role === role)
      .map((user) => ({
        value: user.id,
        label: t('login.option', { role: t(`login.role.${role}`), name: nameOf(user) }),
      })),
  )
  return [{ value: '', label: t('login.choose') }, ...options]
}
